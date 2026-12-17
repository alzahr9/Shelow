import type { AppSettings, TranscriptSegment } from '@shared/types'
import type { Store } from '../db'
import type { AiService } from './service'

export type LiveEmit = (
  event:
    | { type: 'live-start'; noteId: string | null; id: string; question: string; source: 'auto' | 'manual' }
    | { type: 'live-token'; noteId: string | null; id: string; token: string }
    | { type: 'live-done'; noteId: string | null; id: string; answer: string; latencyMs: number }
    | { type: 'live-error'; noteId: string | null; id: string; message: string }
    | { type: 'live-cancel'; noteId: string | null; id: string | null }
) => void

/** Words that open a question even when the ASR dropped the question mark. */
const QUESTION_STARTERS =
  /^(who|what|when|where|why|how|which|whose|whom|do|does|did|can|could|would|will|should|shall|are|is|was|were|have|has|had|tell me|walk me|talk me|describe|explain|give me|share|any)\b/i

/** Lines that are clearly not addressed to the user. */
const IGNORED = /^(yeah|yep|okay|ok|right|sure|thanks|thank you|mm+|uh+|um+|so|and|but|well|hello|hi)\b/i

export function normaliseQuestion(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9? ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function looksLikeQuestion(text: string, minChars: number): boolean {
  const clean = text.trim()
  if (clean.length < Math.max(6, minChars)) return false
  if (IGNORED.test(clean)) return false
  const words = clean.split(/\s+/).filter(Boolean)
  if (words.length < 3) return false
  if (clean.includes('?')) return true
  return QUESTION_STARTERS.test(clean)
}

/** Keeps the output speakable: no markdown, no stage directions. */
/** Keeps whole sentences while they fit the budget, so a long reply still reads well. */
function clampWords(text: string, maxWords: number): string {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length <= maxWords) return text
  const sentences = text.match(/[^.!?]+[.!?]+["'”]?/g) ?? []
  let out = ''
  for (const sentence of sentences) {
    const next = (out ? `${out} ` : '') + sentence.trim()
    if (next.split(/\s+/).filter(Boolean).length > maxWords) break
    out = next
  }
  if (out) return out
  return `${words.slice(0, maxWords).join(' ')}…`
}

export function tidyAnswer(raw: string, maxWords = 0): string {
  const cleaned = raw
    .replace(/^\s*["'“”]+|["'“”]+\s*$/g, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*#+\s*/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim()
  // A spoken answer is one paragraph: join the model's line breaks, then trim.
  const oneLine = cleaned.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim()
  if (maxWords === 0) return oneLine
  const spoken = clampWords(oneLine, maxWords)
  // A provider can end a stream mid-word (rate limit, dropped socket). Better a
  // shorter sentence than a half one read out loud.
  if (!/[.!?]["'”]?$/.test(spoken)) {
    const lastStop = Math.max(spoken.lastIndexOf('. '), spoken.lastIndexOf('! '), spoken.lastIndexOf('? '))
    if (lastStop > 0) return spoken.slice(0, lastStop + 1)
  }
  return spoken
}

export interface LiveAnswererOptions {
  store: Store
  ai: AiService
  getSettings: () => AppSettings
  getNoteId: () => string | null
  emit: LiveEmit
  log?: (message: string) => void
}

interface PendingQuestion {
  question: string
  source: 'auto' | 'manual'
}

/**
 * Turns the meeting transcript into spoken answers.
 *
 * Detection runs on final lines from the other side only ("Them"), so the user's
 * own speech never triggers an answer. Answers stream token by token; a second
 * question that arrives mid-stream replaces the pending slot, never the stream.
 */
export class LiveAnswerer {
  private readonly store: Store
  private readonly ai: AiService
  private readonly getSettings: () => AppSettings
  private readonly getNoteId: () => string | null
  private readonly emit: LiveEmit
  private readonly log: (message: string) => void

  private tail: string[] = []
  private tailChars = 0
  private busy = false
  private pending: PendingQuestion | null = null
  private abort: AbortController | null = null
  private cooldownUntil = 0
  private lastAsked = ''
  private lastAskedAt = 0
  private inflightId: string | null = null

  constructor(options: LiveAnswererOptions) {
    this.store = options.store
    this.ai = options.ai
    this.getSettings = options.getSettings
    this.getNoteId = options.getNoteId
    this.emit = options.emit
    this.log = options.log ?? (() => undefined)
  }

  /** Feed every final transcript line here; partials are ignored on purpose. */
  ingest(segment: TranscriptSegment): void {
    if (segment.isFinal === false) return
    const text = segment.text.trim()
    if (!text) return
    const speaker = segment.speaker?.trim() || ''
    this.remember(`${speaker || 'Speaker'}: ${text}`)

    const settings = this.getSettings()
    const live = settings.live
    if (!live?.enabled) return
    if (live.mode !== 'auto') return
    // Only the other side asks questions we need to answer.
    if (speaker && speaker !== 'Them') return
    if (Date.now() < this.cooldownUntil) return
    if (!looksLikeQuestion(text, live.minQuestionChars)) return

    const normalised = normaliseQuestion(text)
    if (normalised === this.lastAsked && Date.now() - this.lastAskedAt < 60_000) return

    this.pending = { question: text, source: 'auto' }
    if (!this.busy) void this.runPending()
  }

  /** Manual trigger from the hotkey, the overlay button or the app. */
  ask(question?: string, source: 'auto' | 'manual' = 'manual'): void {
    const settings = this.getSettings()
    if (!settings.live?.enabled) {
      this.emit({
        type: 'live-error',
        noteId: this.getNoteId(),
        id: 'off',
        message: 'Live answers are off — turn them on in Settings'
      })
      return
    }
    const text = question?.trim() || this.lastThemLine() || ''
    if (!text) {
      this.emit({ type: 'live-error', noteId: this.getNoteId(), id: 'manual', message: 'Nothing to answer yet' })
      return
    }
    this.pending = { question: text, source }
    if (this.busy) {
      // Let the running request unwind; its finally block picks the new slot up.
      this.cancel()
      this.pending = { question: text, source }
      return
    }
    void this.runPending()
  }

  cancel(): void {
    if (this.abort) {
      this.abort.abort()
      this.abort = null
    }
    this.pending = null
    if (this.inflightId) {
      this.emit({ type: 'live-cancel', noteId: this.getNoteId(), id: this.inflightId })
    }
  }

  reset(): void {
    this.cancel()
    this.tail = []
    this.tailChars = 0
    this.cooldownUntil = 0
    this.lastAsked = ''
    this.lastAskedAt = 0
    this.busy = false
    this.inflightId = null
  }

  get state(): { busy: boolean; id: string | null } {
    return { busy: this.busy, id: this.inflightId }
  }

  // ------------------------------------------------------------------ internals ---
  private remember(line: string): void {
    this.tail.push(line)
    this.tailChars += line.length
    while (this.tail.length > 12 || this.tailChars > 2400) {
      const dropped = this.tail.shift()
      this.tailChars -= dropped ? dropped.length : 0
    }
  }

  private lastThemLine(): string | null {
    for (let index = this.tail.length - 1; index >= 0; index--) {
      const line = this.tail[index]
      if (line.startsWith('Them: ')) return line.slice(6).trim()
    }
    const last = this.tail[this.tail.length - 1]
    return last ? last.replace(/^[^:]+: /, '').trim() : null
  }

  private async runPending(): Promise<void> {
    const request = this.pending
    this.pending = null
    if (!request) return

    const settings = this.getSettings()
    const live = settings.live
    const noteId = this.getNoteId()
    const id = `live-${Date.now().toString(36)}`
    const started = Date.now()
    this.busy = true
    this.inflightId = id
    this.abort = new AbortController()

    const controller = this.abort
    this.emit({ type: 'live-start', noteId, id, question: request.question, source: request.source })

    let answer = ''
    let released = false
    let held = ''
    const release = () => {
      if (released) return
      released = true
      if (held) this.emit({ type: 'live-token', noteId, id, token: held })
      held = ''
    }

    try {
      const recent = this.tail.slice()
      if (recent.length && normaliseQuestion(recent[recent.length - 1]) === normaliseQuestion(request.question)) {
        recent.pop()
      }
      const reply = await this.ai.answerLive(
        {
          question: request.question,
          recentLines: recent,
          persona: live.persona,
          resumeText: live.resumeText,
          answerStyle: live.answerStyle,
          language: settings.transcriptionLanguage,
          signal: controller.signal
        },
        (token) => {
          answer += token
          // Hold the first characters so a "SKIP" reply never flashes on screen.
          if (!released) {
            held += token
            if (held.trim().length >= 6) release()
            return
          }
          this.emit({ type: 'live-token', noteId, id, token })
        }
      )

      if (controller.signal.aborted) return

      const budget = live.answerStyle === 'normal' ? 110 : 65
      const cleaned = tidyAnswer(reply, budget)
      if (!cleaned || /^skip\b/i.test(cleaned)) {
        released = true
        this.emit({ type: 'live-error', noteId, id, message: 'That line was not a question' })
        return
      }
      release()

      const latencyMs = Date.now() - started
      this.lastAsked = normaliseQuestion(request.question)
      this.lastAskedAt = Date.now()
      this.cooldownUntil = Date.now() + Math.max(0, live.cooldownMs ?? 2500)
      this.emit({ type: 'live-done', noteId, id, answer: cleaned, latencyMs })

      if (noteId) {
        try {
          this.store.appendLiveAnswer({ noteId, question: request.question, answer: cleaned, latencyMs, source: request.source })
        } catch (error) {
          this.log(`live answer was not stored: ${(error as Error).message}`)
        }
      }
      this.log(`live answer ${id} in ${latencyMs} ms (${cleaned.length} chars)`)
    } catch (error) {
      if (controller.signal.aborted) return
      const message = error instanceof Error ? error.message : String(error)
      this.log(`live answer failed: ${message}`)
      this.emit({ type: 'live-error', noteId, id, message })
    } finally {
      if (this.abort === controller) this.abort = null
      this.busy = false
      this.inflightId = null
      if (this.pending) void this.runPending()
    }
  }
}

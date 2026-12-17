import fs from 'node:fs'
import type { AppSettings, EngineSettings, Note, TranscriptSegment } from '@shared/types'
import { LocalLlama, RemoteLlm, type LlmEngine } from '../engines/llm'
import type { Store } from '../db'
import {
  buildChatMessages,
  buildChunkSummaryMessages,
  buildLiveAnswerMessages,
  buildMergeMessages,
  buildRecipeMessages,
  buildSummaryMessages,
  chunkTranscript,
  formatTranscript,
  type LivePromptInput
} from './prompts'

export type AiEvent =
  | { type: 'summary-start'; noteId: string }
  | { type: 'summary-token'; noteId: string; token: string }
  | { type: 'summary-done'; noteId: string; summary: string; elapsedMs: number }
  | { type: 'chat-token'; noteId: string; token: string }
  | { type: 'chat-done'; noteId: string; content: string }
  | { type: 'live-start'; noteId: string | null; id: string; question: string; source: 'auto' | 'manual' }
  | { type: 'live-token'; noteId: string | null; id: string; token: string }
  | { type: 'live-done'; noteId: string | null; id: string; answer: string; latencyMs: number }
  | { type: 'live-error'; noteId: string | null; id: string; message: string }
  | { type: 'ai-error'; noteId?: string; message: string }

interface RemotePreset {
  baseUrl: string
  defaultModel: string
}

export const REMOTE_PRESETS: Record<string, RemotePreset> = {
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-3.8-flash' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'openai/gpt-oss-120b' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen2.5:7b-instruct' },
  'openai-compatible': { baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' }
}

/** Local weights a browser-style API cannot serve (for example a downloaded GGUF). */
const LOCAL_WEIGHTS = /\.(gguf|bin)$/i

/**
 * The model field is shared between local and hosted engines, so switching the
 * engine can leave a local file name behind. Hosted APIs reject that with a 404
 * ("model ... not found"), so fall back to the engine's own default whenever the
 * stored value cannot belong to it.
 */
/** Model ids providers have retired; stored settings are repaired away from them. */
const RETIRED_MODELS: Record<string, string[]> = {
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-70b-versatile', 'mixtral-8x7b-32768', 'gemma2-9b-it', 'qwen/qwen3-32b'],
  gemini: ['gemini-2.5-flash', 'gemini-2.0-flash']
}

export function modelForEngine(engine: string, configured?: string): string {
  const value = configured?.trim() ?? ''
  const preset = REMOTE_PRESETS[engine] ?? REMOTE_PRESETS['openai-compatible']
  if (engine === 'local-llama') return value && !LOCAL_WEIGHTS.test(value) ? 'qwen2.5-3b-instruct-q4_k_m.gguf' : value || 'qwen2.5-3b-instruct-q4_k_m.gguf'
  if (!value || LOCAL_WEIGHTS.test(value) || (RETIRED_MODELS[engine] ?? []).includes(value)) return preset.defaultModel
  return value
}

/**
 * Wraps the single "generate text from a meeting" interface the UI needs:
 * notes generation, grounded chat, and recipes. Engines are created lazily from
 * settings and kept warm, then released after a period of inactivity so a local
 * model does not hold several gigabytes of RAM while the app is idle.
 */
export class AiService {
  /**
   * Two engines can be warm at once: the notes engine and, when the user picked a
   * different one for live answers, the live engine. Keeping both avoids reloading
   * a local model every time a question lands.
   */
  private cached = new Map<string, { engine: LlmEngine; used: number }>()
  private idle: NodeJS.Timeout | null = null

  constructor(
    private readonly store: Store,
    private readonly getSettings: () => AppSettings,
    private readonly emit: (event: AiEvent) => void
  ) {}

  // ---------------------------------------------------------------- engines ---
  private static keyFor(config: EngineSettings['llm']): string {
    return [config.engine, config.model, config.baseUrl ?? '', config.apiKey ? 'key' : '', config.customModelPath ?? ''].join('|')
  }

  private engineFor(config: EngineSettings['llm'], feature: 'notes' | 'live' = 'notes'): LlmEngine {
    const key = `${feature}|${AiService.keyFor(config)}`
    const hit = this.cached.get(key)
    if (hit) {
      hit.used = Date.now()
      return hit.engine
    }

    let engine: LlmEngine
    if (config.engine === 'local-llama') {
      const custom = config.customModelPath?.trim()
      engine = new LocalLlama({
        model: custom && fs.existsSync(custom) ? custom : modelForEngine('local-llama', config.model)
      })
    } else {
      const preset = REMOTE_PRESETS[config.engine] ?? REMOTE_PRESETS['openai-compatible']
      const baseUrl = config.baseUrl?.trim() || preset.baseUrl
      if (!config.apiKey && config.engine !== 'ollama') {
        throw new Error(`${config.engine} needs an API key — add one in Settings`)
      }
      engine = new RemoteLlm({
        baseUrl,
        apiKey: config.apiKey ?? '',
        model: modelForEngine(config.engine, config.model),
        provider: config.engine,
        onModelResolved: (model) => {
          const settings = this.getSettings()
          if (feature === 'live') {
            const live = settings.engines.liveLlm
            if (!live || live.model === model) return
            console.log(`[llm] remembering '${model}' for live answers`)
            this.store.saveSettings({
              ...settings,
              engines: { ...settings.engines, liveLlm: { ...live, model } }
            })
            return
          }
          if (settings.engines.llm.model === model) return
          console.log(`[llm] remembering '${model}' in settings`)
          this.store.saveSettings({
            ...settings,
            engines: { ...settings.engines, llm: { ...settings.engines.llm, model } }
          })
        }
      })
    }
    this.cached.set(key, { engine, used: Date.now() })
    while (this.cached.size > 2) {
      let oldestKey = ''
      let oldest = Infinity
      for (const [candidate, entry] of this.cached) {
        if (entry.used < oldest) {
          oldest = entry.used
          oldestKey = candidate
        }
      }
      if (!oldestKey) break
      const evicted = this.cached.get(oldestKey)
      this.cached.delete(oldestKey)
      void evicted?.engine.stop().catch(() => undefined)
    }
    return engine
  }

  /** One tiny round trip so Settings can prove an engine actually answers. */
  async testEngine(kind: 'llm' | 'live' = 'llm'): Promise<string> {
    const settings = this.getSettings()
    const engine = this.engineFor(this.config(settings, kind === 'live' ? 'live' : 'notes'), kind === 'live' ? 'live' : 'notes')
    let text = ''
    await engine.chat(
      [{ role: 'user', content: 'Reply with the single word: ready' }],
      { maxTokens: 128, temperature: 0 },
      (token) => {
        text += token
      }
    )
    return text.trim().slice(0, 40) || 'no text returned'
  }

  private config(settings: AppSettings, feature: 'notes' | 'live' = 'notes'): EngineSettings['llm'] {
    const base = settings.engines.llm
    const override = feature === 'live' ? settings.engines.liveLlm : settings.engines.summarizerLlm
    if (!override) return base
    const merged: EngineSettings['llm'] = { ...base, ...override }
    // Same provider as the notes engine: reuse its key instead of asking twice.
    if (override.engine === base.engine && !override.apiKey) merged.apiKey = base.apiKey
    return merged
  }

  private touch(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => {
      void this.release()
    }, 10 * 60_000)
    this.idle.unref?.()
  }

  async release(): Promise<void> {
    const engines = Array.from(this.cached.values())
    this.cached.clear()
    for (const entry of engines) await entry.engine.stop().catch(() => undefined)
  }

  // ------------------------------------------------------------------ notes ---
  /** Exposed for the translation flow so both features share one engine. */
  getStore(): Store {
    return this.store
  }

  getNote(noteId: string) {
    return this.store.getNote(noteId)
  }

  listSegments(noteId: string) {
    return this.store.listSegments(noteId)
  }

  /** One-shot completion with the configured engine. */
  async complete(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    options: { maxTokens?: number; temperature?: number } = {}
  ): Promise<string> {
    const engine = this.engineFor(this.config(this.getSettings()))
    this.touch()
    let text = ''
    await engine.chat(
      messages,
      { maxTokens: options.maxTokens ?? 1200, temperature: options.temperature ?? 0 },
      (token) => {
        text += token
      }
    )
    return text
  }
  async summarizeNote(noteId: string): Promise<string> {
    const settings = this.getSettings()
    const note = this.store.getNote(noteId)
    if (!note) throw new Error('note not found')
    const segments = this.store.listSegments(noteId)
    if (segments.length === 0) throw new Error('this note has no transcript yet')

    const transcript = formatTranscript(segments)
    const config = this.config(settings)
    const engine = this.engineFor(config)
    const started = Date.now()
    this.emit({ type: 'summary-start', noteId })

    try {
      let summary: string
      const chunks = chunkTranscript(transcript, 9000)
      if (chunks.length === 1) {
        summary = await engine.chat(
          buildSummaryMessages({ note, transcript, previousNotes: note.summary || undefined }),
          { temperature: 0.2, maxTokens: 1400 },
          (token) => this.emit({ type: 'summary-token', noteId, token })
        )
      } else {
        const partials: string[] = []
        for (let index = 0; index < chunks.length; index++) {
          const part = await engine.chat(
            buildChunkSummaryMessages({ title: note.title, transcript: chunks[index], part: index + 1, parts: chunks.length }),
            { temperature: 0.2, maxTokens: 900 }
          )
          partials.push(part)
          this.emit({ type: 'summary-token', noteId, token: `\n\n_(${index + 1}/${chunks.length} sections processed)_\n\n` })
        }
        summary = await engine.chat(buildMergeMessages({ title: note.title, partials }), { temperature: 0.2, maxTokens: 1500 }, (token) =>
          this.emit({ type: 'summary-token', noteId, token })
        )
      }

      const cleaned = summary.trim()
      this.store.updateNote(noteId, { summary: cleaned })
      this.emit({ type: 'summary-done', noteId, summary: cleaned, elapsedMs: Date.now() - started })
      return cleaned
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.emit({ type: 'ai-error', noteId, message })
      throw error
    } finally {
      this.touch()
    }
  }

  // ------------------------------------------------------------------- chat ---
  async chat(noteId: string, question: string): Promise<string> {
    const settings = this.getSettings()
    const note = this.store.getNote(noteId)
    if (!note) throw new Error('note not found')

    const segments = this.store.listSegments(noteId)
    const history = this.store.listChatMessages(noteId)
      .filter((message) => message.role === 'user' || message.role === 'assistant')
      .slice(-6)
      .map((message) => ({ role: message.role as 'user' | 'assistant', content: message.content }))

    const engine = this.engineFor(this.config(settings))
    this.store.appendChatMessage(noteId, 'user', question)

    try {
      const answer = await engine.chat(
        buildChatMessages({
          question,
          context: [
            {
              title: note.title,
              date: new Date(note.startedAt ?? note.createdAt).toLocaleString('en-US'),
              summary: note.summary || undefined,
              transcript: formatTranscript(segments)
            }
          ],
          history
        }),
        { temperature: 0.3, maxTokens: 900 },
        (token) => this.emit({ type: 'chat-token', noteId, token })
      )
      const cleaned = answer.trim()
      this.store.appendChatMessage(noteId, 'assistant', cleaned)
      this.emit({ type: 'chat-done', noteId, content: cleaned })
      return cleaned
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.emit({ type: 'ai-error', noteId, message })
      throw error
    } finally {
      this.touch()
    }
  }

  // ---------------------------------------------------------------- live ---
  /**
   * Streams one spoken-style answer. The caller owns the question detection,
   * the abort signal and persistence, so this stays a thin model call.
   */
  async answerLive(input: LivePromptInput & { signal?: AbortSignal }, onToken: (token: string) => void): Promise<string> {
    const settings = this.getSettings()
    const engine = this.engineFor(this.config(settings, 'live'), 'live')
    this.touch()
    const reply = await engine.chat(
      buildLiveAnswerMessages(input),
      {
        temperature: 0.45,
        maxTokens: input.answerStyle === 'normal' ? 320 : 200,
        signal: input.signal
      },
      onToken
    )
    return reply.trim()
  }

  // ---------------------------------------------------------------- recipes ---
  /** Runs a saved prompt against one note and stores the result as a new note. */
  async runRecipe(noteId: string, name: string, template: string): Promise<Note> {
    const settings = this.getSettings()
    const source = this.store.getNote(noteId)
    if (!source) throw new Error('note not found')

    const engine = this.engineFor(this.config(settings))
    const transcript = formatTranscript(this.store.listSegments(noteId))

    try {
      const output = await engine.chat(
        buildRecipeMessages({ recipe: template, note: source, transcript }),
        { temperature: 0.3, maxTokens: 1200 },
        (token) => this.emit({ type: 'chat-token', noteId, token })
      )
      const created = this.store.createNote({
        title: `${name} — ${source.title}`,
        source: 'manual',
        summary: output.trim(),
        startedAt: Date.now()
      })
      return created
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.emit({ type: 'ai-error', noteId, message })
      throw error
    } finally {
      this.touch()
    }
  }

  dispose(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    void this.release()
  }
}

/** Segments helper kept here so callers do not need to know the row shape. */
export function transcriptOf(store: Store, noteId: string): TranscriptSegment[] {
  return store.listSegments(noteId)
}


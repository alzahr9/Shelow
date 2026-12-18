import { BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { Segmenter, type SpeechSegment } from './audio/vad'
import { encodeWav } from './audio/wav'
import fs from 'node:fs'
import path from 'node:path'
import { cpuThreads, modelFile } from './engines/runtime'
import { LocalWhisper, RemoteWhisper, setRemoteRequestInterval, type AsrEngine } from './engines/asr'
import { LiveCaptionsSource, openLiveCaptions } from './engines/live-captions'
import type { Store } from './db'
import type { AppSettings, CaptureSource, CaptureStartOptions, CaptureState, TranscriptSegment } from '@shared/types'
import { logLine } from './log'

export type { CaptureSource, CaptureStartOptions, CaptureState }

interface QueueItem {
  source: CaptureSource
  segment: SpeechSegment
  /** Provisional rows replace themselves in the UI; final rows are persisted. */
  kind: 'final' | 'partial'
  /** Stable id for a partial row so later snapshots update it in place. */
  id?: string
  /** The partial this final row supersedes. */
  replaces?: string
}

const SOURCE_SPEAKER: Record<CaptureSource, string> = { mic: 'You', system: 'Them' }
const PROMPT_TAIL = 220

/** Writes one 100 ms batch as 16-bit little-endian mono PCM. */
function writeSpool(fd: number, samples: Float32Array): void {
  const buffer = Buffer.allocUnsafe(samples.length * 2)
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]))
    buffer.writeInt16LE(Math.round(value < 0 ? value * 0x8000 : value * 0x7fff), index * 2)
  }
  try {
    fs.writeSync(fd, buffer)
  } catch {
    /* a disk hiccup must not stop the transcript */
  }
}

/** Builds the configured transcription engine; falls back to on-device whisper. */
/** How hard the app listens: low sensitivity needs a louder voice to open a segment. */
export const VAD_THRESHOLDS = { low: 0.02, normal: 0.008, high: 0.004 } as const

/** How aggressively the recorder cuts audio into utterances. */
export type LatencyMode = 'instant' | 'balanced' | 'quality'

export interface LatencyProfile {
  hangoverMs: number
  chunkMs: number
  minSpeechMs: number
  maxSegmentMs: number
  partialMinMs: number
  partialIntervalLocal: number
  partialIntervalRemote: number
}

/**
 * Instant keeps utterances short so text lands while the speaker is still
 * talking: a 5 s cap, a 240 ms pause counts as a break, and the first words are
 * read back after ~0.5 s. Quality trades that back for longer context, which the
 * model needs for names and cross-sentence meaning.
 *
 * Measured on a 6C/12T i7-10750H: whisper encodes a full 30 s window per
 * request, so a 3 s clip costs the same ~3 s as a 19 s clip. Short chunks are
 * therefore pure overhead — 5 s chunks transcribe more than twice as fast per
 * second of speech while still ending at the first natural pause.
 */
const LATENCY_PROFILES: Record<LatencyMode, LatencyProfile> = {
  instant: {
    hangoverMs: 240,
    chunkMs: 5_000,
    minSpeechMs: 128,
    maxSegmentMs: 10_000,
    partialMinMs: 460,
    // Partials run on the tiny model (see partialEngineFor), so they are cheap
    // enough to keep the words moving without starving the finals.
    partialIntervalLocal: 2_600,
    partialIntervalRemote: 900
  },
  balanced: {
    hangoverMs: 450,
    chunkMs: 6_000,
    minSpeechMs: 160,
    maxSegmentMs: 15_000,
    partialMinMs: 800,
    partialIntervalLocal: 2_400,
    partialIntervalRemote: 1_800
  },
  quality: {
    hangoverMs: 700,
    chunkMs: 9_000,
    minSpeechMs: 192,
    maxSegmentMs: 25_000,
    partialMinMs: 1_200,
    partialIntervalLocal: 6_000,
    partialIntervalRemote: 3_000
  }
}

export function latencyProfile(mode: LatencyMode | undefined): LatencyProfile {
  return LATENCY_PROFILES[mode ?? 'balanced'] ?? LATENCY_PROFILES.balanced
}

/**
 * A short utterance costs the same as a long one — whisper encodes a padded 30 s
 * window every call — so latency is decided by the model, not the clip. Measured
 * on this CPU: base.en ~2.2 s per line, tiny.en ~1.0 s. Instant and balanced
 * therefore borrow tiny.en when it is installed, and keep the user's choice for
 * the accuracy passes (re-transcribing a finished note).
 */
/** English-only weights: their file name carries a `.en` marker (tiny.en, distil-small.en…). */
export function isEnglishOnlyModel(modelId: string): boolean {
  return /\.en[.-]/i.test(modelId)
}

export function liveModelId(settings: AppSettings): string {
  const asr = settings.engines.asr
  if (asr.engine !== 'local-whisper') return asr.modelId
  if (settings.latency !== 'instant') return asr.modelId
  const configured = asr.modelId ?? ''
  const englishOnly = isEnglishOnlyModel(configured)
  if (englishOnly && !/base|small|distil|medium|large/i.test(configured)) return configured
  // Instant mode may borrow a tiny model — but only one of the same language
  // family. Swapping a multilingual pick for tiny.en made Spanish come back as
  // "[BLANK_AUDIO]" (the English-only weights ignore the language setting).
  const tiny = tinyModelId(!englishOnly)
  return tiny ?? configured
}

/**
 * The smallest installed whisper that speaks the same language as `preferMulti`,
 * or null. English setups may fall back to the multilingual tiny; a multilingual
 * setup never gets the English-only one.
 */
export function tinyModelId(preferMulti = false): string | null {
  const candidates = preferMulti ? ['ggml-tiny-q5_1.bin'] : ['ggml-tiny.en-q5_1.bin', 'ggml-tiny-q5_1.bin']
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(modelFile(candidate))) return candidate
    } catch {
      /* runtime dir not resolvable yet */
    }
  }
  return null
}

export function createAsrEngine(settings: AppSettings, overrides: { language?: string } = {}): AsrEngine {
  const asr = settings.engines.asr
  const language = overrides.language ?? settings.transcriptionLanguage ?? 'auto'
  // `modelId` holds the downloaded whisper file; hosted APIs take their own
  // model names, so never forward a local weights name to them.
  const requested = asr.modelId?.trim() ?? ''
  const remoteModel = !requested || /\.(bin|gguf)$/i.test(requested) ? undefined : requested

  if (asr.engine === 'groq-whisper' && asr.apiKey) {
    return new RemoteWhisper({ provider: 'groq', apiKey: asr.apiKey, model: remoteModel })
  }
  if (asr.engine === 'openai-whisper' && asr.apiKey) {
    return new RemoteWhisper({ provider: 'openai', apiKey: asr.apiKey, model: remoteModel })
  }
  const custom = asr.customModelPath?.trim()
  const localModel = custom || (/\.(bin|gguf)$/i.test(requested) ? requested : asr.localModelPath || undefined)
  return new LocalWhisper({
    model: localModel,
    binary: asr.localBinaryPath || undefined
  })
}

/**
 * Streaming transcription pipeline: renderer audio chunks -> per-source VAD ->
 * queued whisper calls -> transcript rows in SQLite -> live events to the UI.
 * One engine instance is shared so the model stays warm for the whole session.
 */
export class Recorder {
  /** Called after every finalized transcript segment, used for live note drafts. */
  onSegment: ((noteId: string, segment: TranscriptSegment) => void) | null = null
  /** Jargon list first (biases spelling), then the tail of the same speaker. */
  private buildPrompt(source: 'mic' | 'system'): string | undefined {
    const terms = this.settings.jargon?.filter(Boolean).join(', ') ?? ''
    const previous = this.prompts[source] ?? ''
    const merged = [terms ? `Terms: ${terms}.` : '', previous].filter(Boolean).join(' ').trim()
    return merged ? merged.slice(-800) : undefined
  }

  private settings: AppSettings = null as unknown as AppSettings
  private store: Store | null = null
  private engines = new Map<CaptureSource, AsrEngine>()
  /** Cheap tiny-model engine used only for provisional (growing) rows. */
  private partialEngines = new Map<CaptureSource, AsrEngine>()
  private profile: LatencyProfile = latencyProfile('balanced')
  private language = 'auto'
  private segmenters = new Map<CaptureSource, Segmenter>()
  private queue: QueueItem[] = []
  private draining = false
  private drainPromise: Promise<void> | null = null
  /** Sessions are numbered so a detached finish cannot touch a newer recording. */
  private session = 0
  /** Transcription that keeps running after stop() returns. */
  private background: Promise<void> | null = null
  /** Called once a detached tail finishes, so the caller can summarise the note. */
  onBatchComplete?: (noteId: string) => void
  private prompts: Record<CaptureSource, string> = { mic: '', system: '' }
  private lastPartialAt: Record<CaptureSource, number> = { mic: 0, system: 0 }
  private lastPartialText: Record<CaptureSource, string> = { mic: '', system: '' }
  private partialIntervalMs = 1_800
  private captionSource: LiveCaptionsSource | null = null
  private captionPartialId = ''
  private concurrency = 1
  /** Every sample is also written to disk as 16-bit mono PCM, so an ASR outage
   *  never costs the audio itself — the spool can be re-transcribed later. */
  private spool = new Map<CaptureSource, { fd: number; file: string }>()
  private spoolDir = ''
  private state: CaptureState = {
    active: false,
    noteId: null,
    startedAt: null,
    sources: { mic: false, system: false },
    queued: 0,
    processing: false,
    lastError: null,
    partials: 0,
    lastLatencyMs: null,
    segments: 0,
    source: 'audio'
  }

  get current(): CaptureState {
    return { ...this.state, queued: this.queue.length }
  }

  async start(store: Store, settings: AppSettings, options: CaptureStartOptions): Promise<CaptureState> {
    if (this.state.active) await this.stop({ wait: true })
    this.session += 1

    this.store = store
    this.settings = settings
    this.language = settings.transcriptionLanguage || 'auto'
    this.engines.clear()
    this.partialEngines.clear()
    const remote = settings.engines.asr.engine !== 'local-whisper' && Boolean(settings.engines.asr.apiKey)
    this.profile = latencyProfile(settings.latency)
    // One engine per source: the microphone and the meeting never wait on each
    // other's request, which is what made dual capture feel two turns behind.
    this.concurrency = 2
    this.partialIntervalMs = remote
      ? this.profile.partialIntervalRemote
      : this.profile.partialIntervalLocal
    this.queue = []
    this.prompts = { mic: '', system: '' }
    this.segmenters = new Map()
    const captionsSource = settings.engines.asr.engine === 'windows-captions'
    const threshold = VAD_THRESHOLDS[settings.vadSensitivity ?? 'normal']
    const segmenterOptions = {
      threshold,
      hangoverMs: this.profile.hangoverMs,
      chunkMs: this.profile.chunkMs,
      minSpeechMs: this.profile.minSpeechMs,
      maxSegmentMs: this.profile.maxSegmentMs,
      partialMinMs: this.profile.partialMinMs
    }
    if (options.mic) this.segmenters.set('mic', new Segmenter(segmenterOptions))
    if (options.system) this.segmenters.set('system', new Segmenter(segmenterOptions))
    const liveModel = liveModelId(settings)
    if (liveModel !== settings.engines.asr.modelId) {
      console.log(`[pipeline] live capture uses ${liveModel} for speed (configured ${settings.engines.asr.modelId})`)
    }
    const liveSettings: AppSettings = {
      ...settings,
      engines: { ...settings.engines, asr: { ...settings.engines.asr, modelId: liveModel } }
    }
    // Hosted plans cap requests per minute per organisation: the mic and the
    // meeting share that ceiling, so pace finals instead of racing into 429s.
    const asrEngineId = settings.engines.asr.engine
    setRemoteRequestInterval(asrEngineId === 'groq-whisper' ? 3_200 : asrEngineId === 'openai-whisper' ? 200 : 0)
    for (const source of this.segmenters.keys()) {
      const engine = createAsrEngine(liveSettings, { language: this.language })
      this.engines.set(source, engine)
      // Provisional rows only need to be roughly right, so they run on the
      // smallest on-device model that exists — even when the finals are on a
      // hosted engine. Cloud partials were the biggest quota waste of all.
      const tiny = tinyModelId(!isEnglishOnlyModel(liveModel))
      if (tiny) {
        this.partialEngines.set(
          source,
          new LocalWhisper({
            model: tiny,
            binary: settings.engines.asr.localBinaryPath || undefined,
            // Provisional rows are throwaway text: give them a quarter of the
            // machine so a partial can never push a final line back.
            threads: Math.max(2, Math.floor(cpuThreads() / 3))
          })
        )
      }
    }
    this.closeSpool()
    this.spoolDir = options.spoolDir ?? this.spoolDir
    if (this.spoolDir) {
      try {
        fs.mkdirSync(this.spoolDir, { recursive: true })
      } catch {
        /* spool is a safety net, not a requirement */
      }
    }

    this.state = {
      active: true,
      noteId: options.noteId,
      startedAt: Date.now(),
      sources: { mic: options.mic, system: options.system },
      queued: 0,
      processing: false,
      lastError: null,
      partials: 0,
      segments: 0,
      source: captionsSource ? 'windows-captions' : 'audio'
    }
    this.emit()
    logLine(
      'pipeline',
      'start',
      JSON.stringify({
        noteId: options.noteId,
        engine: asrEngineId,
        latency: settings.latency,
        mic: options.mic,
        system: options.system,
        partials: this.partialEngines.size > 0,
        spool: Boolean(this.spoolDir)
      })
    )

    if (captionsSource) {
      // No audio, no model: the OS already transcribed the room, we only read it.
      this.engines.clear()
      if (!this.state.sources.mic && !this.state.sources.system) {
        this.state.sources = { mic: false, system: true }
      }
      if (settings.openLiveCaptions !== false) openLiveCaptions()
      this.startCaptions(settings)
      this.emit()
      return this.current
    }

    // Warm every model now so the first utterance is not delayed.
    for (const engine of [...this.engines.values(), ...this.partialEngines.values()]) {
      void engine.ensureStarted().catch((error: unknown) => {
        this.fail(error instanceof Error ? error.message : String(error))
      })
    }

    return this.current
  }

  /** Called for every 100 ms audio batch the renderer captures. */
  push(source: CaptureSource, samples: Float32Array): void {
    if (!this.state.active) return
    const segmenter = this.segmenters.get(source)
    if (!segmenter) return
    if (this.spoolDir && this.state.noteId && !this.spool.has(source)) this.openSpool(source)
    const slot = this.spool.get(source)
    if (slot) writeSpool(slot.fd, samples)
    const segments = segmenter.push(samples)
    if (process.env.GC_DEBUG_PIPELINE && segments.length > 0) {
      console.log('[pipeline] segments from push', segments.length, segments.map((s) => `${s.startMs}-${s.endMs}`).join(','))
    }
    for (const segment of segments) {
      this.queue.push({ source, segment, kind: 'final' })
      logLine('vad', source, `${segment.startMs}-${segment.endMs}ms`, `peak ${segment.peak.toFixed(3)}`, `queue ${this.queue.length}`)
    }
    this.maybeEnqueuePartial(source, segmenter)
    if (this.queue.length > 0) void this.startDrain()
  }

  /** Reads the Windows Live captions window, which is already fully on-device. */
  private startCaptions(settings: AppSettings): void {
    const noteId = this.state.noteId
    if (!noteId) return
    this.captionPartialId = ''
    const source = new LiveCaptionsSource(
      (event) => {
        const now = Date.now()
        if (!this.state.active) return
        if (event.provisional) {
          const id = this.captionPartialId || `caption-partial-${now}`
          this.captionPartialId = id
          this.state.partials += 1
          this.broadcast('capture:partial', {
            id,
            noteId,
            speaker: settings.captionSpeaker || 'Meeting',
            text: event.text,
            startMs: now,
            endMs: now,
            isFinal: false
          })
          this.emit()
          return
        }
        const segment: TranscriptSegment = {
          id: randomUUID(),
          speaker: settings.captionSpeaker || 'Meeting',
          text: event.text,
          startMs: now,
          endMs: now,
          isFinal: true
        }
        this.store?.appendSegment(noteId, segment)
        this.state.segments += 1
        this.broadcast('capture:segment', { ...segment, replaces: this.captionPartialId || undefined })
        this.captionPartialId = ''
        this.onSegment?.(noteId, segment)
        this.emit()
      },
      (status, detail) => {
        if (status === 'missing') {
          this.fail('Windows Live captions is not running — open it from Start, or let Shelow open it for you.')
        } else if (status === 'error' && detail) {
          this.fail(detail)
        }
      }
    )
    this.captionSource = source
    source.start()
  }


  async stop(options: { wait?: boolean } = {}): Promise<void> {
    if (!this.state.active) {
      if (options.wait) await this.background
      return
    }
    if (this.captionSource) {
      this.captionSource.flush()
      this.captionSource.stop()
      this.captionSource = null
      this.captionPartialId = ''
    }
    for (const segmenter of this.segmenters.values()) {
      for (const segment of segmenter.flush()) {
        this.queue.push({ source: this.sourceOf(segmenter), segment, kind: 'final' })
      }
    }
    this.segmenters.clear()
    const sessionAtStop = this.session
    this.state.active = false
    this.closeSpool()
    this.emit()
    // Detach the remaining work: the user gets the UI back immediately and the
    // queued utterances finish with the engine that started them, so a new
    // recording can begin straight away.
    const items = this.queue
    this.queue = []
    const engines = new Map(this.engines)
    const partialEngines = new Map(this.partialEngines)
    this.engines.clear()
    this.partialEngines.clear()
    const finishedNote = this.state.noteId ?? undefined
    const job = this.drainItems(items, engines, this.store, finishedNote, this.session)
      .then(() => {
        if (finishedNote && this.session === sessionAtStop) this.onBatchComplete?.(finishedNote)
      })
      .catch((error) => console.warn('[pipeline] background pass failed', error))
      .finally(() => {
        // The provisional engines are only ever used for the growing line, so
        // they can be shut down the moment the session ends.
        for (const engine of partialEngines.values()) engine.stop()
      })
    this.background = job
    if (options.wait) await job
    else void job
    this.state.processing = false
    this.emit()
  }

  /** Writes a detached session's utterances, then lets its engine go idle. */
  private async drainItems(
    items: QueueItem[],
    engines: Map<CaptureSource, AsrEngine>,
    store: Recorder['store'],
    noteId: string | undefined,
    session: number
  ): Promise<void> {
    const releaseAll = async (): Promise<void> => {
      for (const engine of engines.values()) {
        await engine.releaseIfIdle(60_000).catch(() => undefined)
      }
    }
    if (items.length === 0) {
      await releaseAll()
      return
    }
    const worker = async (): Promise<void> => {
      while (items.length > 0) {
        const item = items.shift()
        if (!item) break
        try {
          await this.transcribeItem(engines.get(item.source) ?? null, store, noteId, item, session)
        } catch (error) {
          console.log(`[pipeline] background item failed: ${(error as Error).message}`)
        }
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.max(1, Math.min(2, engines.size || 1)) }, () => worker()))
    } finally {
      await releaseAll()
    }
  }

  private sourceOf(target: Segmenter): CaptureSource {
    for (const [source, segmenter] of this.segmenters) {
      if (segmenter === target) return source
    }
    return 'mic'
  }

  /** Queues an in-progress snapshot at most once per interval, per source. */
  private maybeEnqueuePartial(source: CaptureSource, segmenter: Segmenter): void {
    if (!this.state.active) return
    if (this.settings.livePartials === false) return
    const now = Date.now()
    if (now - this.lastPartialAt[source] < this.partialIntervalMs) return
    // Never make the real line wait for a guess: if a final is queued for this
    // source the provisional text is already obsolete.
    if (this.queue.some((item) => item.kind === 'final' && item.source === source)) return
    // Coalesce: only the newest snapshot per source is worth transcribing.
    this.queue = this.queue.filter((item) => !(item.kind === 'partial' && item.source === source))
    const snapshot = segmenter.snapshot()
    if (!snapshot) return
    this.lastPartialAt[source] = now
    this.queue.push({
      source,
      segment: snapshot,
      kind: 'partial',
      id: `partial-${source}-${Math.round(snapshot.startMs)}`
    })
  }
  private startDrain(): Promise<void> {
    if (this.drainPromise) return this.drainPromise
    this.drainPromise = this.drain().finally(() => {
      this.drainPromise = null
    })
    return this.drainPromise
  }

  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    this.state.processing = true
    this.emit()
    const worker = async (): Promise<void> => {
      while (this.queue.length > 0) {
        // Finals outrank partials: the user is waiting on the real words.
        const finalAt = this.queue.findIndex((item) => item.kind === 'final')
        const item = finalAt >= 0 ? this.queue.splice(finalAt, 1)[0] : this.queue.shift()
        if (!item) break
        try {
          await this.transcribe(item)
        } catch (error) {
          // One failed utterance must not abort the rest of the recording.
          this.fail(error instanceof Error ? error.message : String(error))
        }
        this.emit()
      }
    }
    try {
      const workers = Array.from({ length: Math.max(1, this.concurrency) }, () => worker())
      await Promise.all(workers)
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error))
    } finally {
      this.draining = false
      this.state.processing = false
      this.emit()
    }
  }
  private async transcribe(item: QueueItem): Promise<void> {
    // Partials only ever run on the local tiny model: proofreading a sentence
    // with a hosted API burned the quota the finals needed.
    const engine = item.kind === 'partial' ? this.partialEngines.get(item.source) ?? null : this.engines.get(item.source) ?? null
    await this.transcribeItem(engine, this.store, this.state.noteId ?? undefined, item, this.session)
  }

  private async transcribeItem(
    engine: AsrEngine | null,
    store: Recorder['store'],
    noteId: string | undefined,
    item: QueueItem,
    session: number
  ): Promise<void> {
    if (!engine || !store) return
    const owner = session === this.session

    const wav = encodeWav(item.segment.pcm)
    if (process.env.GC_DEBUG_PIPELINE) {
      console.log('[pipeline] transcribe', item.source, item.segment.startMs, item.segment.endMs, 'samples', item.segment.pcm.length)
    }
    const result = await engine.transcribe(wav, {
      language: this.language,
      prompt: this.buildPrompt(item.source)
    })
    const text = result.text.trim()
    logLine('asr', item.kind, item.source, `${item.segment.startMs}-${item.segment.endMs}ms`, `${result.elapsedMs}ms`, JSON.stringify(text.slice(0, 80)))
    if (process.env.GC_DEBUG_PIPELINE) console.log('[pipeline] result', result.elapsedMs, item.kind, JSON.stringify(text.slice(0, 120)))
    if (!text) return

    // segment.endMs is an offset into the recording, so the wall clock moment the
    // speaker stopped is the note start plus that offset.
    const endedAtWall = (this.state.startedAt ?? Date.now()) + item.segment.endMs
    const latencyMs = Math.max(0, Date.now() - endedAtWall)

    if (item.kind === 'partial') {
      if (this.lastPartialText[item.source] === text) return
      this.lastPartialText[item.source] = text
      const provisional: TranscriptSegment = {
        id: item.id ?? randomUUID(),
        startMs: item.segment.startMs,
        endMs: item.segment.endMs,
        text,
        speaker: SOURCE_SPEAKER[item.source],
        isFinal: false
      }
      if (owner) {
        this.state.partials += 1
        this.state.lastLatencyMs = latencyMs
      }
      this.broadcast('capture:partial', { ...provisional, latencyMs })
      return
    }

    this.prompts[item.source] = `${this.prompts[item.source]} ${text}`.trim().slice(-PROMPT_TAIL)
    this.lastPartialText[item.source] = ''
    const replaces = `partial-${item.source}-${Math.round(item.segment.startMs)}`

    const segment: TranscriptSegment = {
      id: randomUUID(),
      startMs: item.segment.startMs,
      endMs: item.segment.endMs,
      text,
      speaker: SOURCE_SPEAKER[item.source],
      isFinal: true
    }

    if (noteId) store.appendSegment(noteId, segment)
    // Measure the gap the user actually feels: the moment speech stopped to the
    // moment the line is on screen.
    if (process.env.GC_DEBUG_PIPELINE) {
      console.log('[latency]', item.source, item.segment.endMs, latencyMs, 'queued', this.queue.length)
    }
    if (owner) this.state.lastLatencyMs = latencyMs
    this.broadcast('capture:segment', { ...segment, replaces, latencyMs })
    if (noteId) this.onSegment?.(noteId, segment)
  }

  private fail(message: string): void {
    logLine('fail', message)
    this.state.lastError = message
    this.emit()
  }

  private openSpool(source: CaptureSource): void {
    if (!this.spoolDir || !this.state.noteId || this.spool.has(source)) return
    try {
      const file = path.join(this.spoolDir, `${this.state.noteId}-${source}.pcm16`)
      const fd = fs.openSync(file, 'a')
      this.spool.set(source, { fd, file })
      logLine('spool', 'writing', file)
    } catch (error) {
      logLine('spool', 'open failed', error instanceof Error ? error.message : String(error))
    }
  }

  private closeSpool(): void {
    for (const slot of this.spool.values()) {
      try {
        fs.closeSync(slot.fd)
      } catch {
        /* already closed */
      }
    }
    this.spool.clear()
  }

  private emit(): void {
    this.broadcast('capture:state', this.current)
  }

  private broadcast(channel: string, payload: unknown): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload)
    }
  }
}


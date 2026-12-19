import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { encodeWav } from '../audio/wav'
import {
  cpuThreads,
  delay,
  freePort,
  resolveModelPath,
  spawnServer,
  waitForServer,
  whisperBinary,
  type ManagedProcess
} from './runtime'

export interface TranscribeOptions {
  language?: string
  prompt?: string
}

export interface TranscribeResult {
  text: string
  engine: string
  elapsedMs: number
}

/**
 * whisper.cpp server kept warm between segments: loading the model once is the
 * difference between ~200 ms and ~2 s per utterance on CPU.
 */
export class LocalWhisper {
  private proc: ManagedProcess | null = null
  private port = 0
  private starting: Promise<void> | null = null
  private readonly model: string
  private readonly binary: string
  private readonly threads: number
  private lastUsed = 0

  constructor(options: { model?: string; binary?: string; threads?: number } = {}) {
    this.model = resolveModelPath(options.model, 'ggml-base.en-q5_1.bin')
    this.binary = options.binary ?? whisperBinary()
    // Two servers run at once (mic + meeting) and each keeps six threads, which
    // measured the same as twelve per server but leaves the rest of the machine
    // free for the language model.
    this.threads = options.threads ?? cpuThreads()
  }

  get modelPath(): string {
    return this.model
  }

  get isRunning(): boolean {
    return this.proc !== null && this.proc.child.exitCode === null
  }

  async ensureStarted(): Promise<void> {
    if (this.isRunning) return
    if (this.starting) return this.starting

    this.starting = (async () => {
      if (!fs.existsSync(this.binary)) throw new Error(`whisper server binary missing: ${this.binary}`)
      if (!fs.existsSync(this.model)) throw new Error(`whisper model missing: ${this.model}`)

      const port = await freePort()
      const proc = spawnServer({
        binary: this.binary,
        args: [
          '--model',
          this.model,
          '--host',
          '127.0.0.1',
          '--port',
          String(port),
          '--threads',
          String(this.threads),
          '--language',
          'auto',
          // Timestamps cost encoding time and nothing in the app reads them.
          '--no-timestamps',
          // Greedy decoding: single beam, single candidate. Measured on this CPU:
          // 3.71 s vs 3.77 s for the same 20 s clip, so it is a small win that
          // also removes sampling variance rather than a large speed-up.
          '--beam-size',
          '1',
          '--best-of',
          '1'
        ],
        logFile: path.join(app.getPath('userData'), 'logs', 'whisper.log')
      })
      this.proc = proc
      this.port = port
      await waitForServer(`http://127.0.0.1:${port}/health`, 90_000)
      await this.waitUntilReady()
    })()

    try {
      await this.starting
    } finally {
      this.starting = null
    }
  }

  /**
   * whisper-server opens its socket before the model finishes loading, so a
   * passing /health only proves the port is bound. Probe with a throwaway
   * inference request: the first 200 means the model is genuinely ready.
   */
  private async waitUntilReady(timeoutMs = 120_000): Promise<void> {
    const silence = encodeWav(new Float32Array(9_600))
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const form = new FormData()
        form.append('file', new Blob([new Uint8Array(silence)], { type: 'audio/wav' }), 'probe.wav')
        form.append('response_format', 'json')
        const response = await fetch(`http://127.0.0.1:${this.port}/inference`, { method: 'POST', body: form })
        if (response.ok) return
      } catch {
        /* server still loading or restarting */
      }
      await delay(500)
    }
    throw new Error('whisper server did not become ready in time')
  }

  async transcribe(wav: Buffer, options: TranscribeOptions = {}): Promise<TranscribeResult> {
    // Bilingual mode: let Whisper detect, but only accept English or Spanish.
    // If it comes back as anything else (noodles of Korean, Vietnamese… when a
    // phone line is noisy) re-run that chunk forced into whichever of the two
    // the model scored highest.
    const bilingual = options.language === 'en+es'
    await this.ensureStarted()
    const started = Date.now()
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'segment.wav')
    form.append('response_format', bilingual ? 'verbose_json' : 'json')
    form.append('temperature', '0')
    if (!bilingual && options.language && options.language !== 'auto') form.append('language', options.language)
    if (options.prompt) form.append('prompt', options.prompt)

    let lastError: Error | null = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(`http://127.0.0.1:${this.port}/inference`, { method: 'POST', body: form })
        if (!response.ok) {
          const detail = await response.text().catch(() => '')
          throw new Error(`whisper inference failed: ${response.status} ${detail.slice(0, 300)}`)
        }
        const payload = (await response.json()) as {
          text?: string
          detected_language?: string
          language_probabilities?: Record<string, number>
        }
        this.lastUsed = Date.now()
        if (bilingual) {
          const detected = String(payload.detected_language ?? '').toLowerCase()
          if (detected !== 'english' && detected !== 'spanish') {
            const probs = payload.language_probabilities ?? {}
            const en = Number(probs.en ?? 0)
            const es = Number(probs.es ?? 0)
            const fallback = en > 0 && en >= es ? 'en' : 'es'
            return this.transcribe(wav, { ...options, language: fallback })
          }
        }
        return { text: (payload.text ?? '').trim(), engine: 'local-whisper', elapsedMs: Date.now() - started }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        // A freshly spawned server can still be binding its socket; retry shortly.
        if (attempt < 2) {
          await delay(400)
          await this.ensureStarted()
        }
      }
    }
    throw lastError ?? new Error('whisper inference failed')
  }

  /** Releases the model when it has been idle for a while. */
  async releaseIfIdle(idleMs = 10 * 60_000): Promise<void> {
    if (!this.lastUsed || Date.now() - this.lastUsed < idleMs) return
    await this.stop()
  }

  async stop(): Promise<void> {
    const proc = this.proc
    this.proc = null
    this.port = 0
    if (proc) await proc.stop()
  }
}

export interface RemoteAsrOptions {
  provider: 'groq' | 'openai'
  apiKey: string
  model?: string
  baseUrl?: string
}

/**
 * Hosted transcription quotas are per organisation, not per recorder: the mic
 * and the meeting share one bucket. A slot gate keeps both engines inside the
 * plan's requests-per-minute instead of letting them race into 429s.
 */
let remoteNextSlot = 0
let remoteIntervalMs = 0

export function setRemoteRequestInterval(ms: number): void {
  remoteIntervalMs = Math.max(0, ms)
  if (remoteIntervalMs === 0) remoteNextSlot = 0
}

async function waitForRemoteSlot(): Promise<void> {
  if (remoteIntervalMs <= 0) return
  const now = Date.now()
  const wait = Math.max(0, remoteNextSlot - now)
  remoteNextSlot = Math.max(now, remoteNextSlot) + remoteIntervalMs
  if (wait > 0) await delay(wait)
}

/** Groq / OpenAI Whisper over their OpenAI-compatible audio endpoint. */
export class RemoteWhisper {
  /** Set while the provider is telling us to slow down; the pipeline skips
   *  provisional rows until it expires. */
  limitedUntil = 0

  constructor(private readonly options: RemoteAsrOptions) {}

  isLimited(): boolean {
    return this.limitedUntil > Date.now()
  }

  private retryDelayMs(header: string | null, body: string): number {
    const fromHeader = header ? Number.parseFloat(header) * 1000 : Number.NaN
    if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.min(fromHeader, 30_000)
    const match = /try again in ([0-9.]+)\s*(ms|s)/i.exec(body)
    if (match) {
      const value = Number.parseFloat(match[1])
      const ms = match[2].toLowerCase() === 'ms' ? value : value * 1000
      if (Number.isFinite(ms)) return Math.min(Math.max(ms, 250), 30_000)
    }
    return 1_500
  }

  async transcribe(wav: Buffer, transcribeOptions: TranscribeOptions = {}): Promise<TranscribeResult> {
    const base =
      this.options.baseUrl ?? (this.options.provider === 'groq' ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1')
    const model =
      this.options.model ?? (this.options.provider === 'groq' ? 'whisper-large-v3-turbo' : 'whisper-1')

    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'segment.wav')
    form.append('model', model)
    form.append('response_format', 'json')
    form.append('temperature', '0')
    if (transcribeOptions.language && transcribeOptions.language !== 'auto' && transcribeOptions.language !== 'en+es') {
      form.append('language', transcribeOptions.language)
    }
    if (transcribeOptions.prompt) form.append('prompt', transcribeOptions.prompt)

    const started = Date.now()
    let response: Response | null = null
    let detail = ''
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await waitForRemoteSlot()
      try {
        response = await fetch(`${base}/audio/transcriptions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${this.options.apiKey}` },
          body: form,
          // A socket that never answers used to hold a worker for minutes and
          // wedge the whole queue. Fail fast and retry instead.
          signal: AbortSignal.timeout(60_000)
        })
      } catch (error) {
        detail = error instanceof Error ? error.message : String(error)
        console.warn('[asr] request failed', detail)
        response = null
        if (attempt === 3) break
        await delay(1_000 * (attempt + 1))
        continue
      }
      if (response.ok) {
        this.limitedUntil = 0
        break
      }
      detail = await response.text().catch(() => '')
      // 429 carries the retry delay in the body or headers; waiting is much
      // friendlier than dropping the sentence the speaker just said.
      if (response.status !== 429) break
      const waitMs = this.retryDelayMs(response.headers.get('retry-after'), detail)
      this.limitedUntil = Date.now() + waitMs
      console.warn(`[asr] ${this.options.provider} ${response.status} — waiting ${waitMs} ms (attempt ${attempt + 1})`)
      if (attempt === 3) break
      await delay(waitMs)
    }

    if (!response || !response.ok) {
      const status = response?.status ?? 0
      throw new Error(`${this.options.provider} transcription failed: ${status || 'network'} ${detail.slice(0, 300)}`)
    }

    const payload = (await response.json()) as { text?: string }
    return {
      text: (payload.text ?? '').trim(),
      engine: `${this.options.provider}-whisper`,
      elapsedMs: Date.now() - started
    }
  }

  async ensureStarted(): Promise<void> {
    /* remote engines need no warm-up */
  }

  async releaseIfIdle(): Promise<void> {}
  async stop(): Promise<void> {}
}

export type AsrEngine = LocalWhisper | RemoteWhisper

/** Small helper so callers can await a first token without racing the server. */
export async function warmup(engine: AsrEngine): Promise<void> {
  await engine.ensureStarted()
  await delay(0)
}

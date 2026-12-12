import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import {
  cpuThreads,
  freePort,
  llamaBinary,
  resolveModelPath,
  spawnServer,
  waitForServer,
  type ManagedProcess
} from './runtime'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatOptions {
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}

export type TokenHandler = (token: string) => void

export interface LlmEngine {
  readonly id: string
  start(): Promise<void>
  chat(messages: ChatMessage[], options: ChatOptions, onToken?: TokenHandler): Promise<string>
  stop(): Promise<void>
}

interface SseDelta {
  choices?: { delta?: { content?: string }; finish_reason?: string | null }[]
  error?: { message?: string }
}

const GEMINI_HOST = /generativelanguage\.googleapis\.com/

/** Streams an OpenAI-compatible /chat/completions response, returning the full text. */
async function streamChat(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  options: ChatOptions,
  onToken?: TokenHandler
): Promise<{ text: string; finish: string | null }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: options.signal
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    const hint =
      response.status === 404
        ? ' — the engine does not offer that model; pick one it lists in Settings'
        : response.status === 401 || response.status === 403
          ? ' — the API key was rejected; paste a valid key in Settings'
          : response.status === 429
            ? ' — rate limit reached; wait a moment or switch models'
            : ''
    throw new Error(`chat failed: ${response.status}${hint} ${detail.slice(0, 300)}`)
  }
  if (!response.body) throw new Error('chat failed: empty body')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let finish: string | null = null

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const raw of lines) {
      const line = raw.trim()
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') continue
      try {
        const parsed = JSON.parse(payload) as SseDelta
        if (parsed.error?.message) throw new Error(parsed.error.message)
        const choice = parsed.choices?.[0]
        if (choice?.finish_reason) finish = choice.finish_reason
        const delta = choice?.delta?.content
        if (delta) {
          text += delta
          onToken?.(delta)
        }
      } catch (error) {
        if (error instanceof Error && error.message && !error.message.startsWith('Unexpected')) throw error
      }
    }
  }

  return { text, finish }
}

/** llama.cpp server running the local GGUF model. */
export class LocalLlama implements LlmEngine {
  readonly id = 'local-llama'
  private proc: ManagedProcess | null = null
  private port = 0
  private starting: Promise<void> | null = null
  private readonly model: string
  private readonly binary: string
  private readonly contextSize: number

  constructor(options: { model?: string; binary?: string; contextSize?: number } = {}) {
    this.model = resolveModelPath(options.model, 'qwen2.5-3b-instruct-q4_k_m.gguf')
    this.binary = options.binary ?? llamaBinary()
    this.contextSize = options.contextSize ?? 8192
  }

  get modelPath(): string {
    return this.model
  }

  get isRunning(): boolean {
    return this.proc !== null && this.proc.child.exitCode === null
  }

  async start(): Promise<void> {
    if (this.isRunning) return
    if (this.starting) return this.starting

    this.starting = (async () => {
      if (!fs.existsSync(this.binary)) throw new Error(`llama server binary missing: ${this.binary}`)
      if (!fs.existsSync(this.model)) {
        throw new Error(
          'The offline brain is not installed. Download one in Settings → Local models, or switch to a cloud engine.'
        )
      }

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
          '--ctx-size',
          String(this.contextSize),
          '--threads',
          String(cpuThreads()),
          '--parallel',
          '1',
          '--cont-batching'
        ],
        logFile: path.join(app.getPath('userData'), 'logs', 'llama.log')
      })
      this.proc = proc
      this.port = port
      await waitForServer(`http://127.0.0.1:${port}/health`, 180_000)
    })()

    try {
      await this.starting
    } finally {
      this.starting = null
    }
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}, onToken?: TokenHandler): Promise<string> {
    await this.start()
    const { text } = await streamChat(
      `http://127.0.0.1:${this.port}/v1/chat/completions`,
      {},
      {
        messages,
        stream: true,
        temperature: options.temperature ?? 0.2,
        max_tokens: options.maxTokens ?? 1200
      },
      options,
      onToken
    )
    return text
  }

  async stop(): Promise<void> {
    const proc = this.proc
    this.proc = null
    this.port = 0
    if (proc) await proc.stop()
  }
}

export interface RemoteLlmOptions {
  baseUrl: string
  apiKey: string
  model: string
  provider?: string
  /** Called once when a fallback model actually answers, so the app can remember it. */
  onModelResolved?: (model: string) => void
}

/** Any OpenAI-compatible endpoint: Gemini, Groq, Ollama, LM Studio, OpenAI, DeepSeek… */
export class RemoteLlm implements LlmEngine {
  readonly id: string
  private candidates?: string[]

  constructor(private readonly options: RemoteLlmOptions) {
    this.id = options.provider ?? 'openai-compatible'
  }

  async start(): Promise<void> {}

  /**
   * Google keeps retired Gemini ids in its /models listing while still answering
   * 404 "no longer available to new users" for generation, so the listing alone
   * cannot pick a working model. Order a fallback ladder (newest first) and let
   * chat() walk it whenever the API rejects a name.
   */
  private async candidateModels(): Promise<string[]> {
    if (this.candidates) return this.candidates
    const provider = this.options.provider ?? 'openai-compatible'
    const configured = this.options.model.trim()

    // Newest-first preference per provider. A provider can retire an id while
    // still listing it, so every name here is a fallback, not a guarantee.
    const ladders: Record<string, string[]> = {
      gemini: [
        'gemini-3.8-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash',
        'gemini-flash-latest',
        'gemini-3.1-flash-lite',
        'gemini-2.5-flash'
      ],
      groq: [
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
        'qwen/qwen3.8-27b',
        'meta-llama/llama-4-scout-17b-16e-instruct',
        'meta-llama/llama-4-maverick-17b-128e-instruct',
        'llama-3.1-8b-instant',
        'llama-3.3-70b-versatile'
      ],
      'openai-compatible': ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4.1']
    }

    const ladder = ladders[provider] ?? []
    let available: string[] = []
    if (this.options.apiKey) {
      try {
        const base = this.options.baseUrl.replace(/\/+$/, '')
        const response = await fetch(`${base}/models`, {
          headers: { authorization: `Bearer ${this.options.apiKey}` }
        })
        if (response.ok) {
          const body = (await response.json()) as { data?: Array<{ id?: string }> }
          available = (body.data ?? [])
            .map((entry) => String(entry.id ?? '').replace(/^models\//, ''))
            .filter(Boolean)
        }
      } catch {
        /* discovery is best effort; the ladder below still applies */
      }
    }

    // Audio, speech, guard and embedding models cannot answer a chat request.
    const notChat = /whisper|tts|orpheus|guard|embed|moderation|rerank|distil|audio|vision-only/i
    let usable: string[] = []
    if (provider === 'gemini') {
      usable = available.length > 0 ? ladder.filter((id) => available.includes(id)) : ladder
    } else if (provider === 'groq') {
      const listed = available.filter((id) => !notChat.test(id))
      usable =
        listed.length > 0
          ? [...ladder.filter((id) => listed.includes(id)), ...listed.filter((id) => !ladder.includes(id))]
          : ladder
    } else {
      // Arbitrary servers decide their own names; only trust the configured id.
      usable = []
    }

    const ordered = [configured, ...usable].filter((id, index, all) => id && all.indexOf(id) === index)
    this.candidates = ordered.length > 0 ? ordered : [configured]
    return this.candidates
  }
  async chat(messages: ChatMessage[], options: ChatOptions = {}, onToken?: TokenHandler): Promise<string> {
    if (!this.options.apiKey) throw new Error('missing API key')
    const candidates = await this.candidateModels()
    let failure: unknown = new Error('chat failed: no model candidates')
    for (const model of candidates) {
      try {
        // Gemini's OpenAI shim counts its thinking pass against max_tokens, so a
        // tight cap (200 for a short live answer) comes back as finish=length
        // after three or four words. Give it headroom; the prompt still keeps
        // the answer to a few sentences.
        const requested = options.maxTokens ?? 1200
        const cap = GEMINI_HOST.test(this.options.baseUrl) ? Math.max(requested, 2048) : requested
        const { text, finish } = await streamChat(
          `${this.options.baseUrl.replace(/\/+$/, '')}/chat/completions`,
          { authorization: `Bearer ${this.options.apiKey}` },
          {
            model,
            messages,
            stream: true,
            temperature: options.temperature ?? 0.2,
            max_tokens: cap
          },
          options,
          onToken
        )
        if (finish === 'length' && text.trim().length < 60) {
          console.warn(`[llm] '${model}' stopped on the token cap after ${text.length} chars (cap ${cap})`)
        }
        if (model !== this.candidates?.[0]) {
          console.log(`[llm] served by fallback model '${model}'`)
          // Remember the working id so the next request does not pay for a retry.
          this.candidates = [model, ...(this.candidates ?? []).filter((id) => id !== model)]
          this.options.onModelResolved?.(model)
        }
        return text
      } catch (error) {
        failure = error
        const message = (error as Error)?.message ?? ''
        // 404/400 = this key cannot use that model id, 429/503 = that specific
        // model is rate limited or overloaded right now. Both are worth one hop
        // down the ladder; auth failures (401/403) are not.
        const retryable = /\bchat failed: (400|404|429|503)\b/.test(message)
        if (!retryable || model === candidates[candidates.length - 1]) throw error
        console.log(`[llm] model '${model}' was rejected (${message.slice(0, 80)}); trying the next one`)
      }
    }
    throw failure
  }

  async stop(): Promise<void> {}
}



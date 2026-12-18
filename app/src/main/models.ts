import fs from 'node:fs'
import path from 'node:path'
import { modelsDir } from './engines/runtime'

/**
 * Catalogue of models the app can run locally. Anything already bundled in the
 * portable build shows up as ready; anything missing can be fetched on demand so
 * the same binaries work on a fresh machine.
 *
 * Tiers are deliberately plain-language so a non-technical user can pick:
 * lightweight → fast → balanced → quality → max.
 */
export type ModelTier = 'lightweight' | 'fast' | 'balanced' | 'quality' | 'max'
export type ModelLanguage = 'en' | 'multi'

export interface ModelSpec {
  id: string
  name: string
  kind: 'asr' | 'llm'
  tier: ModelTier
  language: ModelLanguage
  bytes: number
  /** Rough resident memory in GB while the model is loaded. */
  ramGb: number
  url: string
  note: string
  /** Highlighted as the pick for this role. */
  recommended?: boolean
}

export interface ModelStatus extends ModelSpec {
  present: boolean
  downloadedBytes: number
  path: string
}

const WHISPER = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main'
const BARTOWSKI = 'https://huggingface.co/bartowski'

export const MODELS: ModelSpec[] = [
  // ---------------------------------------------------------------- speech ---
  {
    id: 'ggml-tiny.en-q5_1.bin',
    name: 'Whisper tiny.en',
    kind: 'asr',
    tier: 'lightweight',
    language: 'en',
    bytes: 32_166_155,
    ramGb: 0.35,
    url: `${WHISPER}/ggml-tiny.en-q5_1.bin`,
    note: 'Smallest English model. Very fast, rough with names and accents.'
  },
  {
    id: 'ggml-base.en-q5_1.bin',
    name: 'Whisper base.en',
    kind: 'asr',
    tier: 'fast',
    language: 'en',
    bytes: 59_721_011,
    ramGb: 0.5,
    url: `${WHISPER}/ggml-base.en-q5_1.bin`,
    note: 'Keeps up with live speech on a laptop CPU. The default for English.',
    recommended: true
  },
  {
    id: 'ggml-small.en-q5_1.bin',
    name: 'Whisper small.en',
    kind: 'asr',
    tier: 'quality',
    language: 'en',
    bytes: 190_098_681,
    ramGb: 0.9,
    url: `${WHISPER}/ggml-small.en-q5_1.bin`,
    note: 'Clearly better wording, about 3x slower — best for re-transcribing a finished call.'
  },
  {
    id: 'ggml-small.en-q8_0.bin',
    name: 'Whisper small.en (q8)',
    kind: 'asr',
    tier: 'quality',
    language: 'en',
    bytes: 264_477_561,
    ramGb: 1.0,
    url: `${WHISPER}/ggml-small.en-q8_0.bin`,
    note: 'Small.en at higher precision (q8_0) — a little sharper than the q5_1 at the same speed.'
  },
  {
    id: 'ggml-tiny-q5_1.bin',
    name: 'Whisper tiny (multilingual)',
    kind: 'asr',
    tier: 'lightweight',
    language: 'multi',
    bytes: 32_152_673,
    ramGb: 0.35,
    url: `${WHISPER}/ggml-tiny-q5_1.bin`,
    note: 'Tiny model that also handles Spanish and 90+ other languages.'
  },
  {
    id: 'ggml-base-q5_1.bin',
    name: 'Whisper base (multilingual)',
    kind: 'asr',
    tier: 'fast',
    language: 'multi',
    bytes: 59_707_625,
    ramGb: 0.6,
    url: `${WHISPER}/ggml-base-q5_1.bin`,
    note: 'Live-speed multilingual transcription — the pick if meetings switch between English and Spanish.'
  },
  {
    id: 'ggml-small-q5_1.bin',
    name: 'Whisper small (multilingual)',
    kind: 'asr',
    tier: 'quality',
    language: 'multi',
    bytes: 190_085_487,
    ramGb: 1.0,
    url: `${WHISPER}/ggml-small-q5_1.bin`,
    note: 'Solid multilingual accuracy for recorded calls; slower than real time on CPU.'
  },
  {
    id: 'ggml-small-q8_0.bin',
    name: 'Whisper small multilingual (q8)',
    kind: 'asr',
    tier: 'quality',
    language: 'multi',
    bytes: 264_464_607,
    ramGb: 1.0,
    url: `${WHISPER}/ggml-small-q8_0.bin`,
    note: 'Small multilingual at q8_0 precision — slightly better than the q5_1, same speed.'
  },
  {
    id: 'ggml-medium-q5_0.bin',
    name: 'Whisper medium (multilingual)',
    kind: 'asr',
    tier: 'quality',
    language: 'multi',
    bytes: 539_212_467,
    ramGb: 1.5,
    url: `${WHISPER}/ggml-medium-q5_0.bin`,
    note: 'Middle ground between small and large: more accurate across languages, slower than real time on CPU.'
  },
  {
    id: 'ggml-large-v3-turbo-q5_0.bin',
    name: 'Whisper large-v3-turbo',
    kind: 'asr',
    tier: 'max',
    language: 'multi',
    bytes: 574_041_195,
    ramGb: 1.9,
    url: `${WHISPER}/ggml-large-v3-turbo-q5_0.bin`,
    note: 'Best accuracy available locally, all languages. Needs a strong CPU; use it for re-transcription, not live capture.'
  },
  {
    id: 'ggml-large-v3-turbo-q8_0.bin',
    name: 'Whisper large-v3-turbo (q8)',
    kind: 'asr',
    tier: 'max',
    language: 'multi',
    bytes: 874_188_075,
    ramGb: 2.4,
    url: `${WHISPER}/ggml-large-v3-turbo-q8_0.bin`,
    note: 'Turbo at q8_0 precision — a bit sharper than the q5_0, still only for re-transcription.'
  },
  {
    id: 'ggml-large-v3-q5_0.bin',
    name: 'Whisper large-v3',
    kind: 'asr',
    tier: 'max',
    language: 'multi',
    bytes: 1_081_140_203,
    ramGb: 2.6,
    url: `${WHISPER}/ggml-large-v3-q5_0.bin`,
    note: 'The most accurate multilingual Whisper. CPU-only: several times slower than real time — use for re-transcribing a finished recording.'
  },
  {
    id: 'ggml-distil-small.en.bin',
    name: 'Distil Whisper small.en',
    kind: 'asr',
    tier: 'balanced',
    language: 'en',
    bytes: 336_191_657,
    ramGb: 1.2,
    url: 'https://huggingface.co/distil-whisper/distil-small.en/resolve/main/ggml-distil-small.en.bin',
    note: 'Distilled model: close to small.en accuracy at closer to base.en speed.'
  },

  // ------------------------------------------------------------------ text ---
  {
    id: 'SmolLM2-1.7B-Instruct-Q4_K_M.gguf',
    name: 'SmolLM2 1.7B Instruct',
    kind: 'llm',
    tier: 'lightweight',
    language: 'en',
    bytes: 1_055_609_824,
    ramGb: 1.6,
    url: `${BARTOWSKI}/SmolLM2-1.7B-Instruct-GGUF/resolve/main/SmolLM2-1.7B-Instruct-Q4_K_M.gguf`,
    note: 'Small and quick. Fine for short notes, weakest at long reasoning.'
  },
  {
    id: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    name: 'Qwen2.5 1.5B Instruct',
    kind: 'llm',
    tier: 'fast',
    language: 'multi',
    bytes: 1117320736,
    ramGb: 1.5,
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    note: 'Half the memory of the 3B and roughly twice as fast, lighter notes. Good on low-RAM machines.'
  },
  {
    id: 'gemma-2-2b-it-Q4_K_M.gguf',
    name: 'Gemma 2 2B Instruct',
    kind: 'llm',
    tier: 'balanced',
    language: 'multi',
    bytes: 1_708_582_752,
    ramGb: 2.4,
    url: `${BARTOWSKI}/gemma-2-2b-it-GGUF/resolve/main/gemma-2-2b-it-Q4_K_M.gguf`,
    note: 'Pleasant, concise writing style. Good middle ground for summaries and follow-up emails.'
  },
  {
    id: 'qwen2.5-3b-instruct-q4_k_m.gguf',
    name: 'Qwen2.5 3B Instruct',
    kind: 'llm',
    tier: 'balanced',
    language: 'multi',
    bytes: 2104932768,
    ramGb: 2.6,
    url: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf',
    note: 'Default notes engine: the best notes you can get on a 6-core laptop CPU in ~30 seconds.'
  },
  {
    id: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf',
    name: 'Llama 3.2 3B Instruct',
    kind: 'llm',
    tier: 'quality',
    language: 'multi',
    bytes: 2_019_377_696,
    ramGb: 2.8,
    url: `${BARTOWSKI}/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf`,
    note: 'Strong instruction following and tidy action items. Alternative flavour to Qwen 3B.'
  },
  {
    id: 'Phi-3.5-mini-instruct-Q4_K_M.gguf',
    name: 'Phi-3.5 mini Instruct',
    kind: 'llm',
    tier: 'quality',
    language: 'en',
    bytes: 2_393_232_672,
    ramGb: 3.2,
    url: `${BARTOWSKI}/Phi-3.5-mini-instruct-GGUF/resolve/main/Phi-3.5-mini-instruct-Q4_K_M.gguf`,
    note: 'Excellent at structured extraction (owners, dates, decisions) and long transcripts.'
  },
  {
    id: 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    name: 'Qwen3 4B Instruct',
    kind: 'llm',
    tier: 'quality',
    language: 'multi',
    bytes: 2_497_280_736,
    ramGb: 3.4,
    url: `${BARTOWSKI}/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf`,
    note: 'Newest generation at 4B: noticeably better writing than 3B models, still usable on CPU.'
  },
  {
    id: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf',
    name: 'Qwen2.5 7B Instruct',
    kind: 'llm',
    tier: 'max',
    language: 'multi',
    bytes: 4_683_074_240,
    ramGb: 5.6,
    url: `${BARTOWSKI}/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf`,
    note: 'Best quality that still fits a 16 GB laptop. Slow: expect minutes per meeting, best for overnight re-runs.'
  }
]

export const TIER_LABEL: Record<ModelTier, string> = {
  lightweight: 'Lightest',
  fast: 'Fastest',
  balanced: 'Balanced',
  quality: 'Best quality',
  max: 'Maximum quality'
}

export function modelPath(id: string): string {
  return path.join(modelsDir(), id)
}

export function listModels(): ModelStatus[] {
  return MODELS.map((spec) => {
    const file = modelPath(spec.id)
    let downloadedBytes = 0
    try {
      downloadedBytes = fs.statSync(file).size
    } catch {
      downloadedBytes = 0
    }
    return { ...spec, present: downloadedBytes > 0, downloadedBytes, path: file }
  })
}

export interface DownloadProgress {
  id: string
  receivedBytes: number
  totalBytes: number
  done: boolean
  error?: string
}

/**
 * Streams a model into `<models>/<id>.part` and renames it when complete, so a
 * cancelled download never leaves a half-valid model behind.
 */
export async function downloadModel(
  id: string,
  onProgress: (progress: DownloadProgress) => void
): Promise<{ ok: boolean; path?: string; error?: string }> {
  const spec = MODELS.find((entry) => entry.id === id)
  if (!spec) return { ok: false, error: 'unknown model' }
  const target = modelPath(spec.id)
  const partial = `${target}.part`
  fs.mkdirSync(path.dirname(target), { recursive: true })

  try {
    const response = await fetch(spec.url, { redirect: 'follow' })
    if (!response.ok || !response.body) {
      return { ok: false, error: `HTTP ${response.status}` }
    }
    const totalBytes = Number(response.headers.get('content-length') ?? spec.bytes) || spec.bytes
    const handle = await fs.promises.open(partial, 'w')
    let receivedBytes = 0
    let lastReport = 0
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        await handle.write(chunk)
        receivedBytes += chunk.byteLength
        const now = Date.now()
        if (now - lastReport > 400) {
          lastReport = now
          onProgress({ id, receivedBytes, totalBytes, done: false })
        }
      }
    } finally {
      await handle.close()
    }
    await fs.promises.rename(partial, target)
    onProgress({ id, receivedBytes, totalBytes, done: true })
    return { ok: true, path: target }
  } catch (error) {
    try {
      await fs.promises.rm(partial, { force: true })
    } catch {
      /* ignore */
    }
    const message = error instanceof Error ? error.message : String(error)
    onProgress({ id, receivedBytes: 0, totalBytes: spec.bytes, done: true, error: message })
    return { ok: false, error: message }
  }
}

/**
 * Turns engine/network failures into one short, human sentence.
 *
 * The raw text (which can include a whole JSON error with organisation ids) is
 * logged to the console instead of being shown, because a wall of JSON in a
 * toast is noise the user cannot act on.
 */

const ENGINE_LABELS: Record<string, string> = {
  'local-whisper': 'the on-device model',
  'groq-whisper': 'Groq',
  'openai-whisper': 'OpenAI',
  'local-llama': 'the on-device model',
  ollama: 'Ollama',
  gemini: 'Gemini',
  groq: 'Groq',
  'openai-compatible': 'the endpoint'
}

export function engineLabel(engine?: string): string {
  if (!engine) return 'the engine'
  return ENGINE_LABELS[engine] ?? engine
}

function extractStatus(raw: string): number | null {
  const explicit = /\b(?:chat|transcription|summarization) failed:\s*(\d{3})\b/.exec(raw)
  if (explicit) return Number(explicit[1])
  const code = /"code"\s*:\s*"?(\d{3})"?/i.exec(raw)
  if (code) return Number(code[1])
  const loose = /\b(4\d{2}|5\d{2})\b/.exec(raw)
  return loose ? Number(loose[1]) : null
}

export function friendlyError(error: unknown, engine?: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  const label = engineLabel(engine)
  const lower = raw.toLowerCase()
  const status = extractStatus(raw)

  if (status === 429 || lower.includes('rate limit') || lower.includes('quota')) {
    return `${label} is rate limited right now — the app is retrying on its own.`
  }
  if (status === 401 || status === 403 || lower.includes('invalid api key') || lower.includes('authorization')) {
    return `${label} rejected the API key — check it in Settings.`
  }
  if (status === 404 || lower.includes('model_not_found') || lower.includes('does not exist') || lower.includes('not available')) {
    return `${label} doesn't offer that model — choose another one in Settings.`
  }
  if (lower.includes('fetch failed') || lower.includes('enotfound') || lower.includes('eai_again') || lower.includes('network') || lower.includes('timeout')) {
    return `Can't reach ${label} — check your connection or switch to the on-device model.`
  }
  if (lower.includes('enoent') || lower.includes('missing')) {
    return `A local model file is missing — open Settings → Local models.`
  }
  if (lower.includes('permission') || lower.includes('not allowed') || lower.includes('denied')) {
    return `The microphone or system audio was blocked — check Windows privacy settings.`
  }
  if (lower.includes('no device') || lower.includes('not found:') || lower.includes('device is busy')) {
    return `That audio device is not available — pick another one in Settings → Capture.`
  }

  const clean = raw.replace(/\s+/g, ' ').replace(/^chat failed:\s*/i, '').trim()
  if (!clean) return 'Something went wrong.'
  return clean.length > 120 ? `${clean.slice(0, 117)}…` : clean
}

/** Logs the full detail for support while the UI shows the short version. */
export function reportError(scope: string, error: unknown, engine?: string): string {
  const raw = error instanceof Error ? error.stack ?? error.message : String(error ?? '')
  console.error(`[${scope}]`, raw)
  return friendlyError(error, engine)
}

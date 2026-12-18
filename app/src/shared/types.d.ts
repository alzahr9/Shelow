/**
 * Shared domain types used by main, preload and renderer.
 * Derived from the reference app's data model (documents/transcripts/recipes/chat).
 */

export type Platform = 'win32' | 'darwin' | 'linux'

/** Colour schemes shipped with Shelow. `system` follows the OS. */
export type ThemeName = 'system' | 'black' | 'wolf' | 'dusk' | 'sand' | 'slate'

/**
 * The live copilot: listens to the meeting and drafts an answer the moment the
 * other side asks something. Everything here is user-tunable.
 */
export interface LiveSettings {
  /** Master switch for the live answer pipeline. */
  enabled: boolean
  /** `auto` answers questions as they are detected, `manual` only on hotkey/button. */
  mode: 'auto' | 'manual'
  /** Who the answers are for: role, seniority, speaking style. */
  persona: string
  /** Background the answers may use (resume, project notes, talking points). */
  resumeText: string
  /** Short = 2-3 spoken sentences, normal = up to ~6 sentences. */
  answerStyle: 'short' | 'normal'
  /** Ignore very short utterances that only look like questions. */
  minQuestionChars: number
  /** Quiet period after an answer before another question can trigger one. */
  cooldownMs: number
  /** Keep the overlay out of screen shares (SetWindowDisplayAffinity). */
  hideFromCapture: boolean
  /** Show the answer card in the floating overlay as well as in the app. */
  showOverlayCard: boolean
}

/** One answer produced by the live copilot and kept with its note. */
export interface LiveAnswer {
  id: string
  noteId: string | null
  question: string
  answer: string
  createdAt: number
  latencyMs?: number
  source: 'auto' | 'manual'
}

export interface AppInfo {
  version: string
  platform: Platform
  arch: string
  electron: string
  node: string
  chrome: string
  userDataDir: string
  dbPath: string
  build: string
}

export type NoteSource = 'meeting' | 'dictation' | 'upload' | 'manual'

export interface Attendee {
  name: string
  email?: string
  isSelf?: boolean
  role?: 'organizer' | 'attendee'
}

export interface TranscriptWord {
  text: string
  startMs: number
  endMs: number
  speaker?: string
  confidence?: number
}

export interface TranscriptSegment {
  id: string
  startMs: number
  endMs: number
  text: string
  speaker?: string
  isFinal: boolean
  /** Present on final rows: the provisional row this text supersedes. */
  replaces?: string
}

export interface Note {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  startedAt?: number
  endedAt?: number
  source: NoteSource
  attendees: Attendee[]
  calendarEventId?: string
  folderId?: string
  /** AI generated summary, markdown */
  summary: string
  /** user-authored notes above the summary, markdown */
  privateNotes: string
  /** user-authored notes shared with others, markdown */
  publicNotes: string
  tags: string[]
  deletedAt?: number
  transcriptDeletedAt?: number
  isLive?: boolean
}

export interface ChatMessageAttachment {
  kind: 'note' | 'file' | 'transcript'
  id: string
  label: string
}

export interface ChatMessage {
  id: string
  chatId: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  createdAt: number
  attachments?: ChatMessageAttachment[]
  citations?: { noteId: string; startMs?: number; label: string }[]
  isStreaming?: boolean
  error?: string
}

export interface Chat {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  noteIds: string[]
  messages: ChatMessage[]
}

export interface Recipe {
  id: string
  name: string
  /** markdown instructions; supports {{transcript}} style placeholders */
  prompt: string
  builtIn: boolean
  appliesTo: 'note' | 'meeting' | 'selection'
  outputKind: 'replace-summary' | 'append' | 'chat'
}

export interface Folder {
  id: string
  name: string
  parentId?: string
  createdAt: number
}

export type AsrEngine = 'local-whisper' | 'windows-captions' | 'groq-whisper' | 'openai-whisper'
export type LlmEngine = 'local-llama' | 'openai-compatible' | 'gemini' | 'groq' | 'ollama'

export interface EngineSettings {
  asr: {
    engine: AsrEngine
    modelId: string
    language: string
    localBinaryPath?: string
    localModelPath?: string
    /** a whisper ggml file the user picked from disk */
    customModelPath?: string
    apiKey?: string
  }
  llm: {
    engine: LlmEngine
    model: string
    baseUrl?: string
    apiKey?: string
    temperature: number
    maxTokens: number
    /** a .gguf file the user picked from disk */
    customModelPath?: string
  }
  summarizerLlm?: {
    engine: LlmEngine
    model: string
    baseUrl?: string
    apiKey?: string
  }
  /**
   * Optional override for the live-copilot answers. Left undefined the live
   * answers use the notes engine, so a machine with one local model keeps one
   * model loaded. Set it to answer live questions with a different model (a
   * smaller local one, or a cloud model that is much faster).
   */
  liveLlm?: {
    engine: LlmEngine
    model: string
    baseUrl?: string
    apiKey?: string
    customModelPath?: string
  }
}

export interface AppSettings {
  /** Speaker label used for Windows Live captions, which carry no speaker data. */
  captionSpeaker?: string
  /** Let Shelow start the OS captions app when a recording begins. */
  openLiveCaptions?: boolean
  /** Target language for the Translate action ('en' | 'es'). */
  translateTarget?: 'en' | 'es'
  theme: ThemeName
  /** Interface language; English when unset. Falls back per string, not per screen. */
  uiLanguage?: string
  live: LiveSettings
  transcribeSystemAudio: boolean
  microphoneDeviceId?: string
  noiseSuppression: boolean
  autoDetectMeetings: boolean
  startAtLogin: boolean
  autoSummarize: boolean
  /** Show provisional words while someone is still speaking. */
  livePartials: boolean
  captionsAuto: boolean
  captionsOpacity: number
  captionsAlwaysOnTop: boolean
  liveNotes: boolean
  vadSensitivity: 'low' | 'normal' | 'high'
  /** How fast the transcript has to appear. */
  latency: 'instant' | 'balanced' | 'quality'
  transcriptionLanguage: string
  summaryLanguage: string
  jargon: string[]
  engines: EngineSettings
  retentionDays: number | null
  /** where exports are written; null = Documents\Shelow Exports */
  exportDir: string | null
  /** editable keyboard shortcuts, accelerator strings */
  hotkeys: Record<HotkeyAction, string>
}

export type HotkeyAction =
  | 'recordToggle'
  | 'captionsToggle'
  | 'answerNow'
  | 'newNote'
  | 'search'
  | 'chat'
  | 'settings'


export interface ShortcutEntry {
  kind: 'desktop' | 'startmenu'
  path: string
  exists: boolean
  target: string
}

export interface EngineTestResult {
  ok: boolean
  message: string
  ms: number
  model?: string
}

/** A free-form notepad page: plain text, no meeting attached. */
export interface Pad {
  id: string
  title: string
  body: string
  createdAt: number
  updatedAt: number
}

export interface SearchHit {
  noteId: string
  title: string
  snippet: string
  where: 'title' | 'notes' | 'transcript'
}

export interface ImportState {
  active: boolean
  name: string
  index: number
  total: number
  phase: 'idle' | 'reading' | 'decoding' | 'transcribing' | 'summarizing' | 'done' | 'error'
  message?: string
}

export interface DownloadState {
  id: string
  label: string
  status: 'idle' | 'downloading' | 'verifying' | 'done' | 'error'
  bytesReceived: number
  totalBytes: number
  error?: string
  path?: string
}

export type CaptureSource = 'mic' | 'system'

export interface CaptureStartOptions {
  noteId: string
  mic: boolean
  system: boolean
  /** Where the main process writes the raw 16-bit audio safety copy. */
  spoolDir?: string
}

/** Live state of the audio pipeline, mirrored into the UI. */
export interface CaptureState {
  active: boolean
  noteId: string | null
  startedAt: number | null
  sources: { mic: boolean; system: boolean }
  queued: number
  processing: boolean
  lastError: string | null
  /** Provisional rows emitted this session. */
  partials: number
  /** Milliseconds from end of speech to the line reaching the screen. */
  lastLatencyMs?: number | null
  /** Segments finalised this session. */
  segments: number
  /** Where the text comes from: our own audio pipeline or the OS captions. */
  source?: 'audio' | 'windows-captions'
}

/** Streamed events pushed from the main process while an AI job runs. */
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
  | { type: 'live-cancel'; noteId: string | null; id: string }
  | { type: 'translate-start'; noteId: string; lang: string }
  | { type: 'translate-progress'; noteId: string; lang: string; done: number; total: number }
  | { type: 'translate-done'; noteId: string; lang: string; lines: number }
  | { type: 'ai-error'; noteId?: string; message: string }
export interface ModelStatusInfo {
  id: string
  name: string
  kind: 'asr' | 'llm'
  tier: 'lightweight' | 'fast' | 'balanced' | 'quality' | 'max'
  language: 'en' | 'multi'
  ramGb: number
  recommended?: boolean
  url: string
  bytes: number
  note: string
  present: boolean
  downloadedBytes: number
  path: string
}

export interface ModelProgress {
  id: string
  receivedBytes: number
  totalBytes: number
  done: boolean
  error?: string
}


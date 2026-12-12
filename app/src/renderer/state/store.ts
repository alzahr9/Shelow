import { useEffect, useRef, useState } from 'preact/hooks'
import type { AppInfo, AppSettings, CaptureState, ChatMessage, LiveAnswer, Note, TranscriptSegment } from '@shared/types'

export type View = 'live' | 'notes' | 'chat' | 'recipes' | 'notepad' | 'settings'
export type RecorderState = 'idle' | 'starting' | 'recording' | 'stopping'

export interface Toast {
  id: number
  text: string
  tone: 'info' | 'error' | 'success'
}

export interface UiState {
  booted: boolean
  view: View
  appInfo: AppInfo | null
  notes: Note[]
  selectedNoteId: string | null
  notesQuery: string
  settings: AppSettings
  recorder: RecorderState
  capture: CaptureState | null
  liveSegments: TranscriptSegment[]
  livePartials: TranscriptSegment[]
  levels: { mic: number; system: number }
  /** Bumped whenever transcript rows change, so views can reload them. */
  transcriptVersion: number
  chatMessages: ChatMessage[]
  chatBusy: boolean
  summaryStream: string
  /** Translation in flight: which note and how many lines are done. */
  translateProgress: { noteId: string; lang: 'en' | 'es'; done: number; total: number } | null
  toast: Toast | null
  engineStatus: { asr: string; llm: string }
  /** Streaming live answer: the question plus the tokens received so far. */
  liveAnswer: { id: string; question: string; answer: string; source: 'auto' | 'manual'; startedAt: number } | null
  liveBusy: boolean
  liveError: string | null
  liveHistory: LiveAnswer[]
  /** Bumped whenever the answer history changed, so the view can reload it. */
  liveVersion: number
}

const defaultSettings: AppSettings = {
  theme: 'black',
  uiLanguage: 'en',
  live: {
    enabled: true,
    mode: 'auto',
    persona: '',
    resumeText: '',
    answerStyle: 'short',
    minQuestionChars: 14,
    cooldownMs: 2500,
    hideFromCapture: true,
    showOverlayCard: true
  },
  livePartials: true,
  captionsAuto: true,
  captionsOpacity: 0.72,
  captionsAlwaysOnTop: true,
  transcribeSystemAudio: true,
  noiseSuppression: true,
  autoDetectMeetings: true,
  autoSummarize: true,
  liveNotes: false,
  vadSensitivity: 'normal',
  latency: 'instant',
  startAtLogin: false,
  transcriptionLanguage: 'auto',
  summaryLanguage: 'en',
  jargon: [],
  retentionDays: null,
  exportDir: null,
  hotkeys: {
    recordToggle: 'CommandOrControl+Alt+R',
    captionsToggle: 'CommandOrControl+Alt+L',
    answerNow: 'CommandOrControl+Alt+A',
    newNote: 'CommandOrControl+Alt+N',
    search: 'CommandOrControl+Alt+F',
    chat: 'CommandOrControl+Alt+C',
    settings: 'CommandOrControl+Alt+,'
  },
  engines: {
    asr: {
      engine: 'local-whisper',
      modelId: 'ggml-base.en-q5_1.bin',
      language: 'auto'
    },
    llm: {
      engine: 'local-llama',
      model: 'qwen2.5-3b-instruct-q4_k_m.gguf',
      temperature: 0.2,
      maxTokens: 2048
    }
  }
}

const initialState: UiState = {
  booted: false,
  view: 'live',
  appInfo: null,
  notes: [],
  selectedNoteId: null,
  notesQuery: '',
  settings: defaultSettings,
  recorder: 'idle',
  capture: null,
  liveSegments: [],
  livePartials: [],
  levels: { mic: 0, system: 0 },
  transcriptVersion: 0,
  chatMessages: [],
  chatBusy: false,
  summaryStream: '',
  translateProgress: null,
  toast: null,
  engineStatus: { asr: 'local · offline', llm: 'local · offline' },
  liveAnswer: null,
  liveBusy: false,
  liveError: null,
  liveHistory: [],
  liveVersion: 0
}

type Listener = () => void

class Store {
  private state: UiState = initialState
  private listeners = new Set<Listener>()

  get(): UiState {
    return this.state
  }

  set(patch: Partial<UiState> | ((state: UiState) => Partial<UiState>)): void {
    const next = typeof patch === 'function' ? patch(this.state) : patch
    this.state = { ...this.state, ...next }
    for (const listener of this.listeners) listener()
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

export const store = new Store()

/** Select a slice of the store; re-renders only when the selected value changes. */
export function useStore<T>(selector: (state: UiState) => T): T {
  const selectorRef = useRef(selector)
  selectorRef.current = selector

  const [, force] = useState(0)
  const valueRef = useRef<T>(selector(store.get()))

  useEffect(() => {
    const sync = () => {
      const next = selectorRef.current(store.get())
      if (!Object.is(next, valueRef.current)) {
        valueRef.current = next
        force((n) => n + 1)
      }
    }
    sync()
    return store.subscribe(sync)
  }, [])

  return valueRef.current
}

let toastSeq = 0

export function toast(text: string, tone: Toast['tone'] = 'info', ttlMs = 4200): void {
  const id = ++toastSeq
  store.set({ toast: { id, text, tone } })
  window.setTimeout(() => {
    if (store.get().toast?.id === id) store.set({ toast: null })
  }, ttlMs)
}

/** Closes the current message immediately (the user clicked it, or its ×). */
export function dismissToast(): void {
  if (store.get().toast) store.set({ toast: null })
}






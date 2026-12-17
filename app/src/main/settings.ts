import type { AppSettings } from '@shared/types'

export const defaultSettings: AppSettings = {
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
  transcribeSystemAudio: true,
  noiseSuppression: true,
  autoDetectMeetings: true,
  autoSummarize: true,
  livePartials: true,
  captionsAuto: true,
  captionsOpacity: 0.72,
  captionsAlwaysOnTop: true,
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
    asr: { engine: 'local-whisper', modelId: 'ggml-base.en-q5_1.bin', language: 'auto' },
    llm: { engine: 'local-llama', model: 'qwen2.5-3b-instruct-q4_k_m.gguf', temperature: 0.2, maxTokens: 2048 }
  }
}

import { contextBridge, ipcRenderer } from 'electron'
import type {
  AiEvent,
  AppInfo,
  AppSettings,
  CaptureSource,
  CaptureStartOptions,
  CaptureState,
  ChatMessage,
  EngineTestResult,
  HotkeyAction,
  LiveAnswer,
  ModelProgress,
  ModelStatusInfo,
  Note,
  Pad,
  SearchHit,
  ShortcutEntry,
  TranscriptSegment
} from '@shared/types'

export interface RendererApi {
  listPads: () => Promise<Pad[]>
  getPad: (id: string) => Promise<Pad | null>
  createPad: (input?: { title?: string; body?: string }) => Promise<Pad>
  updatePad: (id: string, patch: { title?: string; body?: string }) => Promise<Pad | null>
  deletePad: (id: string) => Promise<void>
  setCaptionsStyle: (patch: { opacity?: number; alwaysOnTop?: boolean }) => Promise<{ opacity: number; alwaysOnTop: boolean }>
  appInfo(): Promise<AppInfo>

  minimize(): void
  toggleMaximize(): void
  close(): void
  isMaximized(): Promise<boolean>
  onMaximizedChange(callback: (maximized: boolean) => void): () => void

  getSettings(): Promise<AppSettings>
  saveSettings(patch: AppSettings): Promise<AppSettings>

  listNotes(query?: string): Promise<Note[]>
  searchNotes(query: string): Promise<SearchHit[]>
  getNote(id: string): Promise<Note | null>
  createNote(input?: Partial<Note>): Promise<Note>
  updateNote(id: string, patch: Partial<Note>): Promise<Note>
  deleteNote(id: string): Promise<void>

  listTranscript(noteId: string): Promise<TranscriptSegment[]>
  appendTranscript(noteId: string, segment: TranscriptSegment): Promise<void>
  updateSegment(id: string, patch: { text?: string; speaker?: string }): Promise<void>
  renameSpeaker(noteId: string, from: string, to: string): Promise<number>
  deleteSegment(id: string): Promise<void>

  captureStart(options: CaptureStartOptions): Promise<CaptureState>
  captureStop(): Promise<void>
  captureState(): Promise<CaptureState>
  pushAudio(source: CaptureSource, samples: Float32Array): void
  onCaptureSegment(callback: (segment: TranscriptSegment) => void): () => void
  onCapturePartial(callback: (segment: TranscriptSegment) => void): () => void
  onCaptureState(callback: (state: CaptureState) => void): () => void

  summarizeNote(noteId: string): Promise<string>
  noteMarkdown(noteId: string): Promise<string>
  listModels(): Promise<ModelStatusInfo[]>
  downloadModel(id: string): Promise<{ ok: boolean; path?: string; error?: string }>
  onModelProgress(callback: (progress: ModelProgress) => void): () => void
  exportNote(noteId: string): Promise<{ saved: boolean; path?: string; reason?: string }>
  exportAs(noteId: string, format: 'md' | 'txt' | 'srt' | 'vtt'): Promise<string>
  exportDir(): Promise<string>
  pickExportDir(): Promise<string | null>
  openExportDir(): Promise<string>

  /** Asks the app to exit completely, servers included. */
  quit(): Promise<void>
  /** Ends every Shelow process on the machine, including this one. */
  forceQuit(): Promise<void>

  chatHistory(noteId: string): Promise<ChatMessage[]>
  sendChat(noteId: string, question: string): Promise<string>
  clearChat(noteId: string): Promise<void>
  runRecipe(noteId: string, name: string, template: string): Promise<Note>
  onAiEvent(callback: (event: AiEvent) => void): () => void

  liveAsk(question?: string): Promise<boolean>
  liveCancel(): Promise<boolean>
  liveState(): Promise<{ busy: boolean; id: string | null }>
  liveHistory(noteId: string | null): Promise<LiveAnswer[]>
  liveClear(noteId: string | null): Promise<boolean>

  toggleCaptions(): Promise<boolean>
  showCaptions(): Promise<boolean>
  hideCaptions(): Promise<boolean>
  captionsVisible(): Promise<boolean>
  resizeCaptions(size: { width: number; height: number }): Promise<boolean>
  captionsStyle(): Promise<{ opacity: number; alwaysOnTop: boolean }>
  onCaptionsStyle(cb: (style: { opacity: number; alwaysOnTop: boolean }) => void): () => void
  translateNote(noteId: string, lang: 'en' | 'es'): Promise<{ lang: string; lines: number; summary: boolean }>
  getTranslation(
    noteId: string,
    lang: 'en' | 'es'
  ): Promise<{ summary: string | null; segments: Array<{ segmentId: string; text: string }>; languages: string[] }>
  openLiveCaptions(): Promise<boolean>
  liveCaptionsAvailable(): Promise<boolean>

  pickModel(kind: 'asr' | 'llm'): Promise<string | null>
  testEngine(kind: 'asr' | 'llm' | 'live'): Promise<EngineTestResult>

  applyHotkeys(hotkeys: Record<HotkeyAction, string>): Promise<{ action: string; accelerator: string; ok: boolean; error?: string }[]>
  onHotkey(callback: (action: HotkeyAction) => void): () => void

  listShortcuts(): Promise<ShortcutEntry[]>
  createShortcut(kind: 'desktop' | 'startmenu', args?: string): Promise<string>
  removeShortcut(kind: 'desktop' | 'startmenu'): Promise<boolean>
  revealShortcut(kind: 'desktop' | 'startmenu'): Promise<void>

  pickAudio(): Promise<string[]>
  readAudio(file: string): Promise<{ name: string; bytes: Uint8Array }>
}

const api: RendererApi = {
  appInfo: () => ipcRenderer.invoke('app:info'),

  minimize: () => ipcRenderer.send('window:minimize'),
  toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
  close: () => ipcRenderer.send('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onMaximizedChange: (callback) => {
    const listener = (_event: unknown, maximized: boolean) => callback(maximized)
    ipcRenderer.on('window:maximized-changed', listener)
    return () => ipcRenderer.removeListener('window:maximized-changed', listener)
  },

  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),

  listNotes: (query) => ipcRenderer.invoke('notes:list', query),
  listPads: () => ipcRenderer.invoke('pads:list'),
  getPad: (id: string) => ipcRenderer.invoke('pads:get', id),
  createPad: (input?: { title?: string; body?: string }) => ipcRenderer.invoke('pads:create', input),
  updatePad: (id: string, patch: { title?: string; body?: string }) =>
    ipcRenderer.invoke('pads:update', id, patch),
  deletePad: (id: string) => ipcRenderer.invoke('pads:delete', id),
  searchNotes: (query) => ipcRenderer.invoke('notes:search', query),
  getNote: (id) => ipcRenderer.invoke('notes:get', id),
  createNote: (input) => ipcRenderer.invoke('notes:create', input ?? {}),
  updateNote: (id, patch) => ipcRenderer.invoke('notes:update', id, patch),
  deleteNote: (id) => ipcRenderer.invoke('notes:delete', id),

  listTranscript: (noteId) => ipcRenderer.invoke('transcript:list', noteId),
  appendTranscript: (noteId, segment) => ipcRenderer.invoke('transcript:append', noteId, segment),
  updateSegment: (id, patch) => ipcRenderer.invoke('transcript:update', id, patch),
  renameSpeaker: (noteId, from, to) => ipcRenderer.invoke('transcript:rename-speaker', noteId, from, to),
  deleteSegment: (id) => ipcRenderer.invoke('transcript:delete', id),

  captureStart: (options) => ipcRenderer.invoke('capture:start', options),
  captureStop: () => ipcRenderer.invoke('capture:stop'),
  captureState: () => ipcRenderer.invoke('capture:state'),
  pushAudio: (source, samples) => ipcRenderer.send('capture:chunk', source, samples),
  onCapturePartial: (callback) => {
    const listener = (_event: unknown, payload: TranscriptSegment): void => callback(payload)
    ipcRenderer.on('capture:partial', listener)
    return () => ipcRenderer.removeListener('capture:partial', listener)
  },
  onCaptureSegment: (callback) => {
    const listener = (_event: unknown, segment: TranscriptSegment) => callback(segment)
    ipcRenderer.on('capture:segment', listener)
    return () => ipcRenderer.removeListener('capture:segment', listener)
  },
  onCaptureState: (callback) => {
    const listener = (_event: unknown, state: CaptureState) => callback(state)
    ipcRenderer.on('capture:state', listener)
    return () => ipcRenderer.removeListener('capture:state', listener)
  },

  summarizeNote: (noteId) => ipcRenderer.invoke('notes:summarize', noteId),
  noteMarkdown: (noteId) => ipcRenderer.invoke('notes:markdown', noteId),
  exportNote: (noteId) => ipcRenderer.invoke('notes:export', noteId),
  exportAs: (noteId, format) => ipcRenderer.invoke('export:write', noteId, format),
  exportDir: () => ipcRenderer.invoke('export:dir'),
  pickExportDir: () => ipcRenderer.invoke('export:pick-dir'),
  openExportDir: () => ipcRenderer.invoke('export:open-dir'),

  quit: () => ipcRenderer.invoke('app:quit'),
  forceQuit: () => ipcRenderer.invoke('app:force-quit'),

  chatHistory: (noteId) => ipcRenderer.invoke('chat:history', noteId),
  sendChat: (noteId, question) => ipcRenderer.invoke('chat:send', noteId, question),
  clearChat: (noteId) => ipcRenderer.invoke('chat:clear', noteId),
  runRecipe: (noteId, name, template) => ipcRenderer.invoke('recipes:run', noteId, name, template),
  onAiEvent: (callback) => {
    const listener = (_event: unknown, payload: AiEvent) => callback(payload)
    ipcRenderer.on('ai:event', listener)
    return () => ipcRenderer.removeListener('ai:event', listener)
  },

  liveAsk: (question?: string) => ipcRenderer.invoke('live:ask', question),
  liveCancel: () => ipcRenderer.invoke('live:cancel'),
  liveState: () => ipcRenderer.invoke('live:state'),
  liveHistory: (noteId: string | null) => ipcRenderer.invoke('live:history', noteId),
  liveClear: (noteId: string | null) => ipcRenderer.invoke('live:clear', noteId),

  toggleCaptions: () => ipcRenderer.invoke('captions:toggle'),
  showCaptions: () => ipcRenderer.invoke('captions:show'),
  hideCaptions: () => ipcRenderer.invoke('captions:hide'),
  captionsVisible: () => ipcRenderer.invoke('captions:visible'),
  resizeCaptions: (size: { width: number; height: number }) => ipcRenderer.invoke('captions:resize', size),
  setCaptionsStyle: (patch: { opacity?: number; alwaysOnTop?: boolean }) => ipcRenderer.invoke('captions:set-style', patch),
  captionsStyle: () => ipcRenderer.invoke('captions:style'),
  onCaptionsStyle: (cb: (style: { opacity: number; alwaysOnTop: boolean }) => void) => {
    const listener = (_event: unknown, style: { opacity: number; alwaysOnTop: boolean }) => cb(style)
    ipcRenderer.on('captions:style', listener)
    return () => ipcRenderer.removeListener('captions:style', listener)
  },
  translateNote: (noteId: string, lang: 'en' | 'es') => ipcRenderer.invoke('notes:translate', noteId, lang),
  getTranslation: (noteId: string, lang: 'en' | 'es') => ipcRenderer.invoke('notes:translation', noteId, lang),
  openLiveCaptions: () => ipcRenderer.invoke('captions:open-os'),
  liveCaptionsAvailable: () => ipcRenderer.invoke('captions:available'),

  pickModel: (kind) => ipcRenderer.invoke('models:pick', kind),
  testEngine: (kind) => ipcRenderer.invoke('engines:test', kind),

  applyHotkeys: (hotkeys) => ipcRenderer.invoke('hotkeys:apply', hotkeys),
  onHotkey: (callback) => {
    const listener = (_event: unknown, action: HotkeyAction) => callback(action)
    ipcRenderer.on('hotkey', listener)
    return () => ipcRenderer.removeListener('hotkey', listener)
  },

  listShortcuts: () => ipcRenderer.invoke('shortcuts:list'),
  createShortcut: (kind, args) => ipcRenderer.invoke('shortcuts:create', kind, args ?? ''),
  removeShortcut: (kind) => ipcRenderer.invoke('shortcuts:remove', kind),
  revealShortcut: (kind) => ipcRenderer.invoke('shortcuts:reveal', kind),

  pickAudio: () => ipcRenderer.invoke('audio:pick'),
  readAudio: (file) => ipcRenderer.invoke('audio:read', file),

  listModels: () => ipcRenderer.invoke('models:list'),
  downloadModel: (id) => ipcRenderer.invoke('models:download', id),
  onModelProgress: (callback) => {
    const listener = (_event: unknown, progress: ModelProgress) => callback(progress)
    ipcRenderer.on('models:progress', listener)
    return () => ipcRenderer.removeListener('models:progress', listener)
  }
}

contextBridge.exposeInMainWorld('api', api)

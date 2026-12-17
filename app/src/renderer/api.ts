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

/**
 * The renderer-facing API exposed by the preload bridge. Kept in the renderer
 * (instead of relying on a global declaration) so the page can be type-checked
 * without pulling Node typings into the browser target.
 */
export interface RendererApi {
  appInfo(): Promise<AppInfo>

  minimize(): void
  toggleMaximize(): void
  close(): void
  isMaximized(): Promise<boolean>
  onMaximizedChange(callback: (maximized: boolean) => void): () => void

  getSettings(): Promise<AppSettings>
  saveSettings(patch: AppSettings): Promise<AppSettings>

  listNotes(query?: string): Promise<Note[]>
  searchNotes?(query: string): Promise<SearchHit[]>
  listPads(): Promise<Pad[]>
  getPad(id: string): Promise<Pad | null>
  createPad(input?: { title?: string; body?: string }): Promise<Pad>
  updatePad(id: string, patch: { title?: string; body?: string }): Promise<Pad | null>
  deletePad(id: string): Promise<void>
  getNote(id: string): Promise<Note | null>
  createNote(input?: Partial<Note>): Promise<Note>
  updateNote(id: string, patch: Partial<Note>): Promise<Note>
  deleteNote(id: string): Promise<void>

  listTranscript(noteId: string): Promise<TranscriptSegment[]>
  appendTranscript(noteId: string, segment: TranscriptSegment): Promise<void>
  updateSegment?(id: string, patch: { text?: string; speaker?: string }): Promise<void>
  renameSpeaker?(noteId: string, from: string, to: string): Promise<number>
  deleteSegment?(id: string): Promise<void>

  captureStart(options: CaptureStartOptions): Promise<CaptureState>
  captureStop(): Promise<void>
  captureState(): Promise<CaptureState>
  pushAudio(source: CaptureSource, samples: Float32Array): void
  onCaptureSegment(callback: (segment: TranscriptSegment) => void): () => void
  onCapturePartial(callback: (segment: TranscriptSegment) => void): () => void
  onCaptureState(callback: (state: CaptureState) => void): () => void

  summarizeNote(noteId: string): Promise<string>
  noteMarkdown?(noteId: string): Promise<string>
  exportNote?(noteId: string): Promise<{ saved: boolean; path?: string; reason?: string }>
  exportAs?(noteId: string, format: 'md' | 'txt' | 'srt' | 'vtt'): Promise<string>
  exportDir?(): Promise<string>
  pickExportDir?(): Promise<string | null>
  openExportDir?(): Promise<string>
  quit?(): Promise<void>
  forceQuit?(): Promise<void>

  chatHistory(noteId: string): Promise<ChatMessage[]>
  sendChat(noteId: string, question: string): Promise<string>
  clearChat(noteId: string): Promise<void>
  runRecipe(noteId: string, name: string, template: string): Promise<Note>
  onAiEvent(callback: (event: AiEvent) => void): () => void

  liveAsk?(question?: string): Promise<boolean>
  liveCancel?(): Promise<boolean>
  liveState?(): Promise<{ busy: boolean; id: string | null }>
  liveHistory?(noteId: string | null): Promise<LiveAnswer[]>
  liveClear?(noteId: string | null): Promise<boolean>

  listModels?(): Promise<ModelStatusInfo[]>
  downloadModel?(id: string): Promise<{ ok: boolean; path?: string; error?: string }>
  onModelProgress?(callback: (progress: ModelProgress) => void): () => void

  toggleCaptions?(): Promise<boolean>
  showCaptions?(): Promise<boolean>
  resizeCaptions?(size: { width: number; height: number }): Promise<boolean>
  captionsStyle?(): Promise<{ opacity: number; alwaysOnTop: boolean }>
  setCaptionsStyle?(patch: { opacity?: number; alwaysOnTop?: boolean }): Promise<{ opacity: number; alwaysOnTop: boolean }>
  onCaptionsStyle?(cb: (style: { opacity: number; alwaysOnTop: boolean }) => void): () => void
  translateNote?(noteId: string, lang: 'en' | 'es'): Promise<{ lang: string; lines: number; summary: boolean }>
  getTranslation?(
    noteId: string,
    lang: 'en' | 'es'
  ): Promise<{ summary: string | null; segments: Array<{ segmentId: string; text: string }>; languages: string[] }>
  openLiveCaptions?(): Promise<boolean>
  liveCaptionsAvailable?(): Promise<boolean>
  hideCaptions?(): Promise<boolean>
  captionsVisible?(): Promise<boolean>

  pickModel?(kind: 'asr' | 'llm'): Promise<string | null>
  testEngine?(kind: 'asr' | 'llm' | 'live'): Promise<EngineTestResult>

  applyHotkeys?(hotkeys: Record<HotkeyAction, string>): Promise<{ action: string; accelerator: string; ok: boolean; error?: string }[]>
  onHotkey?(callback: (action: HotkeyAction) => void): () => void

  listShortcuts?(): Promise<ShortcutEntry[]>
  createShortcut?(kind: 'desktop' | 'startmenu', args?: string): Promise<string>
  removeShortcut?(kind: 'desktop' | 'startmenu'): Promise<boolean>
  revealShortcut?(kind: 'desktop' | 'startmenu'): Promise<void>

  pickAudio?(): Promise<string[]>
  readAudio?(file: string): Promise<{ name: string; bytes: Uint8Array }>
}

export const api = (window as unknown as { api: RendererApi }).api

import { render } from 'preact'
import type { AppSettings } from '@shared/types'
import { html } from './ui/htm'
import { App } from './app'
import { Captions } from './captions'
import { api } from './api'
import { store, toast } from './state/store'
import { startRecording, stopRecording } from './recording'
import { applyLanguage, normaliseLang } from './i18n'

const root = document.getElementById('root')
if (!root) throw new Error('Root element missing')

const isCaptionsWindow = new URLSearchParams(window.location.search).get('captions') === '1'
if (isCaptionsWindow) document.documentElement.classList.add('cc-window')
render(isCaptionsWindow ? html`<${Captions} />` : html`<${App} />`, root)

// Debug handle: lets the main-process probe drive the UI without synthetic input.
;(window as unknown as { __shelow: { store: typeof store } }).__shelow = { store }

async function boot() {
  try {
    const info = await api?.appInfo?.()
    if (info) store.set({ appInfo: info })
  } catch {
    /* the shell still works without metadata */
  } finally {
    store.set({ booted: true })
  }

  try {
    const settings = await api?.getSettings?.()
    if (settings) {
      store.set({ settings })
      applyTheme(settings.theme)
      applyLanguage(normaliseLang(settings.uiLanguage))
      warnIfBrainMissing(settings)
    }
  } catch {
    /* defaults are fine */
  }
}

/**
 * A slim install ships without the language model. Say so once on first run
 * instead of letting the first summary fail with a spawn error.
 */
function warnIfBrainMissing(settings: AppSettings): void {
  if (settings.engines?.llm?.engine !== 'local-llama') return
  void api
    ?.listModels?.()
    .then((models) => {
      const entry = models?.find((model) => model.id === settings.engines.llm.model)
      if (entry && !entry.present) {
        toast(
          'No offline brain installed — download one in Settings → Local models, or connect a cloud key',
          'info',
          9000
        )
      }
    })
    .catch(() => undefined)
}

function detectTheme(): 'sand' | 'black' {
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'sand' : 'black'
}

/**
 * Applies a Shelow theme. `system` resolves once per settings change; the four
 * explicit themes are pure CSS variable sets keyed off `data-theme`.
 */
let appliedTheme: string | null = null
function applyTheme(theme: string) {
  const resolved = theme === 'system' ? detectTheme() : theme
  if (resolved === appliedTheme) return
  appliedTheme = resolved
  document.documentElement.dataset.theme = resolved
}

store.subscribe(() => applyTheme(store.get().settings.theme))
store.subscribe(() => applyLanguage(normaliseLang(store.get().settings.uiLanguage)))

/** Reload the note list after the main process changed something. */
export function refreshNotes(): void {
  void api
    .listNotes()
    .then((notes) => store.set({ notes }))
    .catch(() => undefined)
}

// Detached transcription keeps writing after a meeting stops; refresh the open
// note when a late line lands so the transcript does not look truncated.
api?.onCaptureSegment?.(() => {
  const current = store.get()
  if (current.recorder === 'idle') {
    store.set({ transcriptVersion: current.transcriptVersion + 1 })
  }
})
// One listener owns every streamed AI event so views stay declarative.
api?.onAiEvent?.((event) => {
  const state = store.get()
  switch (event.type) {
    case 'summary-start':
      store.set({ summaryStream: '' })
      break
    case 'summary-token':
      store.set({ summaryStream: state.summaryStream + event.token })
      break
    case 'summary-done':
      store.set({ summaryStream: '' })
      refreshNotes()
      toast('Notes are ready', 'success')
      break
    case 'translate-start':
      store.set({
        translateProgress: { noteId: event.noteId, lang: event.lang as 'en' | 'es', done: 0, total: 0 }
      })
      break
    case 'translate-progress':
      store.set({
        translateProgress: {
          noteId: event.noteId,
          lang: event.lang as 'en' | 'es',
          done: event.done,
          total: event.total
        }
      })
      break
    case 'translate-done':
      store.set({ translateProgress: null })
      refreshNotes()
      break
    case 'chat-token': {
      const messages = state.chatMessages.slice()
      const last = messages[messages.length - 1]
      if (last && last.role === 'assistant') {
        messages[messages.length - 1] = { ...last, content: last.content + event.token }
      } else {
        messages.push({
          id: 'stream-' + Date.now(),
          chatId: 'local',
          role: 'assistant',
          content: event.token,
          createdAt: Date.now(),
          isStreaming: true
        })
      }
      store.set({ chatMessages: messages })
      break
    }
    case 'chat-done':
      store.set({ chatBusy: false })
      refreshNotes()
      break
    case 'live-start':
      store.set({
        liveAnswer: { id: event.id, question: event.question, answer: '', source: event.source, startedAt: Date.now() },
        liveBusy: true,
        liveError: null
      })
      break
    case 'live-token':
      if (state.liveAnswer && state.liveAnswer.id === event.id) {
        store.set({ liveAnswer: { ...state.liveAnswer, answer: state.liveAnswer.answer + event.token } })
      }
      break
    case 'live-done':
      store.set({
        liveAnswer: state.liveAnswer
          ? { ...state.liveAnswer, id: event.id, answer: event.answer }
          : { id: event.id, question: '', answer: event.answer, source: 'auto', startedAt: Date.now() },
        liveBusy: false,
        liveError: null,
        liveVersion: state.liveVersion + 1
      })
      break
    case 'live-error':
      store.set({ liveBusy: false, liveAnswer: null, liveError: event.message })
      break
    case 'live-cancel':
      store.set({ liveBusy: false, liveAnswer: null })
      break
    case 'ai-error':
      store.set({ chatBusy: false, summaryStream: '' })
      toast(event.message, 'error')
      break
  }
})

void boot()
// Global hotkeys are registered by the main process and mirrored here.
api?.onHotkey?.((action) => {
  const state = store.get()
  if (action === 'recordToggle') {
    if (state.recorder === 'recording') void stopRecording()
    else if (state.recorder === 'idle') void startRecording()
    return
  }
  if (action === 'newNote') {
    void api
      ?.createNote?.({ title: 'Untitled note', source: 'manual' })
      .then((note) => {
        store.set({ view: 'notes', selectedNoteId: note.id })
        refreshNotes()
      })
    return
  }
  if (action === 'search') {
    store.set({ view: 'notes' })
    requestAnimationFrame(() => {
      const input = document.querySelector('input[type="search"]') as HTMLInputElement | null
      input?.focus()
      input?.select()
    })
    return
  }
  if (action === 'chat') {
    store.set({ view: 'chat' })
    return
  }
  if (action === 'settings') store.set({ view: 'settings' })
})
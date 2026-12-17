import { useEffect, useRef, useState } from 'preact/hooks'
import { html } from '../ui/htm'
import { Icon } from '../ui/icons'
import { api } from '../api'
import { store, toast, useStore } from '../state/store'
import { reportError } from '../ui/errors'
import { formatDateTime } from '../ui/format'

const SUGGESTIONS = [
  'What did we decide?',
  'List every action item with an owner',
  'What was left unresolved?',
  'Draft a follow-up email to the attendees'
]

export function ChatView() {
  const notes = useStore((state) => state.notes)
  const selectedNoteId = useStore((state) => state.selectedNoteId)
  const messages = useStore((state) => state.chatMessages)
  const busy = useStore((state) => state.chatBusy)
  const [draft, setDraft] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const selected = notes.find((note) => note.id === selectedNoteId) ?? notes[0] ?? null

  useEffect(() => {
    if (!selected) {
      store.set({ chatMessages: [] })
      return
    }
    if (store.get().selectedNoteId !== selected.id) store.set({ selectedNoteId: selected.id })
    let cancelled = false
    void api
      .chatHistory(selected.id)
      .then((history) => {
        if (!cancelled) store.set({ chatMessages: history })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [selected?.id])

  useEffect(() => {
    const element = scrollRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [messages.length, messages[messages.length - 1]?.content])

  async function send(question: string) {
    const text = question.trim()
    if (!text || !selected || busy) return
    setDraft('')
    store.set((state) => ({
      chatBusy: true,
      chatMessages: [
        ...state.chatMessages,
        {
          id: `local-user-${Date.now()}`,
          chatId: 'local',
          role: 'user',
          content: text,
          createdAt: Date.now()
        },
        {
          id: `local-assistant-${Date.now()}`,
          chatId: 'local',
          role: 'assistant',
          content: '',
          createdAt: Date.now(),
          isStreaming: true
        }
      ]
    }))
    try {
      await api.sendChat(selected.id, text)
    } catch (error) {
      store.set({ chatBusy: false })
      toast(reportError('chat', error, store.get().settings.engines.llm.engine), 'error')
    } finally {
      store.set({ chatBusy: false })
      store.set((state) => ({
        chatMessages: state.chatMessages.map((message) => (message.isStreaming ? { ...message, isStreaming: false } : message))
      }))
    }
  }

  return html`<div class="chat">
    <section class="listpane">
      <div class="listpane__head">
        <div class="listpane__actions">
          <button class="btn btn--primary btn--grow" onClick=${() => store.set({ view: 'notes' })}>
            <${Icon} name="plus" size=${15} /> New note
          </button>
        </div>
      </div>
      <div class="listpane__scroll">
        ${
          notes.length === 0
            ? html`<div class="empty empty--list">
                <${Icon} name="chat" size=${22} />
                <p>No notes yet.</p>
                <p class="muted">Record a meeting first, then ask questions about it.</p>
              </div>`
            : notes.map(
                (note) => html`<button
                  class=${`listrow ${note.id === selected?.id ? 'is-selected' : ''}`}
                  onClick=${() => store.set({ selectedNoteId: note.id })}
                >
                  <span class="listrow__title">${note.title || 'Untitled'}</span>
                  <span class="listrow__meta">${formatDateTime(note.startedAt ?? note.createdAt)}</span>
                </button>`
              )
        }
      </div>
    </section>

    <section class="detail">
      ${
        !selected
          ? html`<div class="empty empty--detail">
              <div class="empty__art" aria-hidden="true"><${Icon} name="chat" size=${28} /></div>
              <h2>Ask your notes anything</h2>
              <p class="muted">Chat answers from your own transcripts, with the meeting as context.</p>
            </div>`
          : html`<div class="chat__pane">
              <header class="detail__head">
                <div class="detail__titles">
                  <h1 class="detail__title">${selected.title || 'Untitled'}</h1>
                  <div class="detail__meta">
                    <span>${formatDateTime(selected.startedAt ?? selected.createdAt)}</span>
                    <span class="dot">·</span>
                    <span>${selected.summary ? 'notes ready' : 'no notes yet'}</span>
                  </div>
                </div>
                <div class="detail__actions">
                  <button
                    class="btn btn--ghost"
                    onClick=${async () => {
                      await api.clearChat(selected.id)
                      store.set({ chatMessages: [] })
                    }}
                  >
                    Clear
                  </button>
                </div>
              </header>

              <div class="chat__scroll" ref=${scrollRef}>
                ${
                  messages.length === 0
                    ? html`<div class="chat__intro">
                        <p class="muted">Ask about this meeting. Answers stay on this machine unless you point the app at a cloud engine.</p>
                        <div class="chat__suggestions">
                          ${SUGGESTIONS.map(
                            (suggestion) =>
                              html`<button class="chip" onClick=${() => void send(suggestion)}>${suggestion}</button>`
                          )}
                        </div>
                      </div>`
                    : messages.map(
                        (message) => html`<div class=${`bubble bubble--${message.role}`}>
                          <div class="bubble__role">${message.role === 'user' ? 'You' : 'Shelow'}</div>
                          <div class="bubble__body">${message.content || (message.isStreaming ? '…' : '')}</div>
                        </div>`
                      )
                }
              </div>

              <form
                class="chat__composer"
                onSubmit=${(event: Event) => {
                  event.preventDefault()
                  void send(draft)
                }}
              >
                <textarea
                  ref=${inputRef}
                  rows=${1}
                  placeholder="Ask anything about this meeting…"
                  value=${draft}
                  onInput=${(event: Event) => setDraft((event.target as HTMLTextAreaElement).value)}
                  onKeyDown=${(event: KeyboardEvent) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      void send(draft)
                    }
                  }}
                ></textarea>
                <button class="btn btn--primary" type="submit" disabled=${busy || !draft.trim()}>
                  <${Icon} name="send" size=${16} />
                </button>
              </form>
            </div>`
      }
    </section>
  </div>`
}

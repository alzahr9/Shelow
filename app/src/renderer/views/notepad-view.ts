import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Pad } from '@shared/types'
import { api } from '../api'
import { store, toast } from '../state/store'
import { html } from '../ui/htm'
import { Icon } from '../ui/icons'

function formatWhen(ms: number): string {
  return new Date(ms).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

function excerpt(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  if (!flat) return 'Empty note'
  return flat.length > 90 ? `${flat.slice(0, 90)}…` : flat
}

function titleOf(pad: Pad): string {
  const title = pad.title.trim()
  if (title) return title
  const firstLine = pad.body.split('\n').map((line) => line.trim()).find(Boolean)
  return firstLine ? firstLine.slice(0, 60) : 'Untitled note'
}

/**
 * Scratchpad for anything that is not a meeting: the rail entry opens a plain
 * two-pane editor with instant local saving.
 */
export function NotepadView() {
  const [pads, setPads] = useState<Pad[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftBody, setDraftBody] = useState('')
  const [savedAt, setSavedAt] = useState(0)
  const [query, setQuery] = useState('')
  const saveTimer = useRef<number | null>(null)
  const loadedRef = useRef<string | null>(null)

  const refresh = async (keepSelection = true) => {
    const next = await api.listPads()
    setPads(next)
    if (!keepSelection || !next.some((pad) => pad.id === selectedId)) {
      if (next.length > 0) setSelectedId(next[0].id)
      else setSelectedId(null)
    }
  }

  useEffect(() => {
    void refresh(false)
  }, [])

  useEffect(() => {
    if (!selectedId) {
      setDraftTitle('')
      setDraftBody('')
      loadedRef.current = null
      return
    }
    if (loadedRef.current === selectedId) return
    loadedRef.current = selectedId
    void api.getPad(selectedId).then((pad) => {
      if (!pad) return
      setDraftTitle(pad.title)
      setDraftBody(pad.body)
      setSavedAt(pad.updatedAt)
    })
  }, [selectedId])

  const flush = async (id: string, title: string, body: string) => {
    const saved = await api.updatePad(id, { title, body })
    if (saved) setSavedAt(saved.updatedAt)
    setPads((current) =>
      current
        .map((pad) => (pad.id === id ? { ...pad, title, body, updatedAt: saved?.updatedAt ?? pad.updatedAt } : pad))
        .sort((a, b) => b.updatedAt - a.updatedAt)
    )
  }

  const scheduleSave = (title: string, body: string) => {
    if (!selectedId) return
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      void flush(selectedId, title, body).catch((error) => toast((error as Error).message, 'error'))
    }, 350)
  }

  const onCreate = async () => {
    const pad = await api.createPad({ title: '', body: '' })
    setPads((current) => [pad, ...current])
    loadedRef.current = null
    setSelectedId(pad.id)
    setDraftTitle('')
    setDraftBody('')
    toast('New notepad note', 'success')
  }

  const onDelete = async () => {
    if (!selectedId) return
    await api.deletePad(selectedId)
    loadedRef.current = null
    setSelectedId(null)
    await refresh(false)
    toast('Notepad note deleted', 'success')
  }

  const copyAll = async () => {
    const text = [draftTitle.trim(), draftBody.trim()].filter(Boolean).join('\n\n')
    await navigator.clipboard.writeText(text)
    toast('Copied', 'success')
  }

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return pads
    return pads.filter(
      (pad) =>
        pad.title.toLowerCase().includes(needle) ||
        pad.body.toLowerCase().includes(needle)
    )
  }, [pads, query])

  return html`<section class="notepad">
    <header class="notepad__list-head">
      <input
        class="input notepad__search"
        placeholder="Search notes"
        value=${query}
        onInput=${(event: Event) => setQuery((event.target as HTMLInputElement).value)}
      />
      <button class="btn btn--primary notepad__new" onClick=${onCreate}>
        <${Icon} name="plus" size=${15} />
        New note
      </button>
    </header>

    <div class="notepad__body">
      <aside class="notepad__list">
        ${visible.length === 0
          ? html`<p class="notepad__empty">${pads.length === 0 ? 'No notes yet — create one.' : 'Nothing matches.'}</p>`
          : visible.map(
              (pad) => html`<button
                class=${'padrow' + (pad.id === selectedId ? ' padrow--active' : '')}
                key=${pad.id}
                onClick=${() => {
                  if (pad.id === selectedId) return
                  if (saveTimer.current && selectedId) {
                    window.clearTimeout(saveTimer.current)
                    saveTimer.current = null
                    void flush(selectedId, draftTitle, draftBody)
                  }
                  setSelectedId(pad.id)
                }}
              >
                <span class="padrow__title">${titleOf(pad)}</span>
                <span class="padrow__when">${formatWhen(pad.updatedAt)}</span>
                <span class="padrow__excerpt">${excerpt(pad.body)}</span>
              </button>`
            )}
      </aside>

      <div class="notepad__editor">
        ${selectedId
          ? html`<div class="notepad__tools">
              <span class="notepad__saved">
                ${savedAt ? `Saved ${formatWhen(savedAt)}` : 'Not saved yet'}
              </span>
              <button class="btn btn--ghost" onClick=${copyAll}>
                <${Icon} name="copy" size=${15} />
                Copy
              </button>
              <button class="btn btn--ghost notepad__danger" onClick=${onDelete}>
                <${Icon} name="trash" size=${15} />
                Delete
              </button>
            </div>
            <input
              class="notepad__title"
              placeholder="Untitled note"
              value=${draftTitle}
              onInput=${(event: Event) => {
                const value = (event.target as HTMLInputElement).value
                setDraftTitle(value)
                scheduleSave(value, draftBody)
              }}
            />
            <textarea
              class="notepad__text"
              placeholder="Write anything — tasks, scratch thoughts, a call summary, quotes. Saved as you type, stored only on this PC."
              value=${draftBody}
              onInput=${(event: Event) => {
                const value = (event.target as HTMLTextAreaElement).value
                setDraftBody(value)
                scheduleSave(draftTitle, value)
              }}
            ></textarea>
            <p class="notepad__hint">${draftBody.trim() ? `${draftBody.trim().split(/\s+/).length} words` : 'Plain text'} · saved on this machine only</p>`
          : html`<div class="notepad__blank">
              <h2>Notepad</h2>
              <p class="muted">
                A scratchpad that is not tied to a meeting: prepare an agenda, paste a call summary, keep a running
                list. It saves as you type and never leaves this PC.
              </p>
              <button class="btn btn--primary" onClick=${onCreate}>Create the first note</button>
            </div>`}
      </div>
    </div>
  </section>`
}

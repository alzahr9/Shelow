import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Note, SearchHit, TranscriptSegment } from '@shared/types'
import { html } from '../ui/htm'
import { t } from '../t'
import { Icon } from '../ui/icons'
import { api } from '../api'
import { startRecording, stopRecording } from '../recording'
import { importAudioFiles } from '../import'
import { store, toast, useStore } from '../state/store'
import { reportError } from '../ui/errors'

function formatDay(ts: number): string {
  const date = new Date(ts)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (same(date, today)) return 'Today'
  if (same(date, yesterday)) return 'Yesterday'
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

/** "Tue 18 Nov · 9:00 AM" — compact, unambiguous, no locale surprises. */
function formatDateTime(ts: number): string {
  const date = new Date(ts)
  const day = date.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })
  return `${day} · ${formatTime(ts)}`
}

/** Strips markdown syntax so list previews read as prose. */
function plainText(source: string): string {
  return source.replace(/^\s*#{1,6}\s+.*(\r?\n|$)/, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+\[[ xX]?\]\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function NotesView() {
  const notes = useStore((s) => s.notes)
  const selectedId = useStore((s) => s.selectedNoteId)
  const query = useStore((s) => s.notesQuery)
  const recorder = useStore((s) => s.recorder)
  const [hits, setHits] = useState<SearchHit[]>([])

  useEffect(() => {
    void refreshNotes()
  }, [])

  useEffect(() => {
    const needle = query.trim()
    if (!needle || !api?.searchNotes) {
      setHits([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      void api
        .searchNotes?.(needle)
        .then((rows) => {
          if (!cancelled) setHits(rows)
        })
        .catch(() => {
          if (!cancelled) setHits([])
        })
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return notes
    return notes.filter(
      (note) =>
        note.title.toLowerCase().includes(needle) ||
        note.summary.toLowerCase().includes(needle) ||
        note.attendees.some((a) => a.name.toLowerCase().includes(needle))
    )
  }, [notes, query])

  const grouped = useMemo(() => {
    const buckets = new Map<string, Note[]>()
    for (const note of filtered) {
      const key = formatDay(note.startedAt ?? note.createdAt)
      const list = buckets.get(key) ?? []
      list.push(note)
      buckets.set(key, list)
    }
    return [...buckets.entries()]
  }, [filtered])

  const selected = notes.find((n) => n.id === selectedId) ?? null

  return html`<div class="notes">
    <section class="listpane">
      <div class="listpane__head">
        <div class="search">
          <${Icon} name="search" size=${15} />
          <input
            type="search"
            placeholder=${t('Search notes')}
            value=${query}
            onInput=${(e: Event) => store.set({ notesQuery: (e.target as HTMLInputElement).value })}
          />
        </div>
        <div class="listpane__actions">
          <button
            class=${'btn ' + (recorder === 'recording' ? 'btn--danger' : 'btn--primary') + ' btn--grow'}
            onClick=${() => void (recorder === 'recording' ? stopRecording() : startRecording())}
            disabled=${recorder === 'starting' || recorder === 'stopping'}
          >
            <${Icon} name=${recorder === 'recording' ? 'stop' : 'mic'} size=${15} />
            ${recorder === 'recording' ? t('Stop') : recorder === 'starting' ? t('Starting…') : t('Record meeting')}
          </button>
          <button class="btn btn--icon" title="New blank note" onClick=${() => void newNote()}>
            <${Icon} name="plus" size=${16} />
          </button>
          <button class="btn btn--icon" title="Import audio or video" onClick=${() => void importAudioFiles()}>
            <${Icon} name="folder" size=${16} />
          </button>
        </div>
      </div>

      ${hits.length > 0
        ? html`<div class="hits">
            <div class="hits__title">${hits.length} match${hits.length === 1 ? '' : 'es'} in transcripts</div>
            ${hits.slice(0, 6).map(
              (hit) => html`<button class="hits__row" onClick=${() => store.set({ selectedNoteId: hit.noteId })}>
                <span class="hits__name">${hit.title || 'Untitled note'}</span>
                <span class="hits__snippet">${hit.snippet}</span>
              </button>`
            )}
          </div>`
        : null}

      <div class="listpane__scroll">
        ${grouped.length === 0
          ? html`<div class="empty empty--list">
              <${Icon} name="note" size=${22} />
              <p>${query ? 'No notes match that search.' : t('No notes yet.')}</p>
              <p class="muted">${t('Record a meeting or write a note to get started.')}</p>
            </div>`
          : grouped.map(
              ([day, items]) => html`<div class="group" key=${day}>
                <div class="group__title">${day}</div>
                ${items.map(
                  (note) => html`<button
                    key=${note.id}
                    class=${'noteitem' + (note.id === selectedId ? ' is-active' : '')}
                    onClick=${() => store.set({ selectedNoteId: note.id })}
                  >
                    <div class="noteitem__title">${note.title || 'Untitled note'}</div>
                    <div class="noteitem__meta">
                      <span>${formatTime(note.startedAt ?? note.createdAt)}</span>
                      ${note.isLive ? html`<span class="badge badge--live"><span class="dot"></span>Live</span>` : null}
                    </div>
                    <div class="noteitem__preview">${plainText(note.summary || note.privateNotes) || 'No notes yet'}</div>
                  </button>`
                )}
              </div>`
            )}
      </div>
    </section>

    <section class="detail">
      ${selected ? html`<${NoteDetail} note=${selected} />` : html`<${EmptyDetail} />`}
    </section>
  </div>`
}

function EmptyDetail() {
  return html`<div class="empty empty--detail">
    <div class="empty__art" aria-hidden="true">
      <${Icon} name="sparkle" size=${30} />
    </div>
    <h2>${t('Your meeting notes live here')}</h2>
    <p class="muted">
      Hit record to capture audio locally, and structured notes will appear as you talk. Everything stays
      on this machine unless you point it at a cloud engine in Settings.
    </p>
    <div class="empty__hints">
      <div class="hint"><${Icon} name="mic" size=${16} /> Audio is transcribed on-device by default</div>
      <div class="hint"><${Icon} name="sparkle" size=${16} /> Notes and summaries are generated from the transcript</div>
      <div class="hint"><${Icon} name="key" size=${16} /> Add a free API key in Settings for faster, bigger models</div>
    </div>
  </div>`
}

async function copyNote(note: Note) {
  try {
    const markdown = (await api?.noteMarkdown?.(note.id)) ?? note.summary ?? ''
    await navigator.clipboard.writeText(markdown)
    toast('Note copied as markdown')
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not copy', 'error')
  }
}

async function exportNote(note: Note) {
  try {
    const result = await api?.exportNote?.(note.id)
    if (!result) return
    if (result.saved) toast(`Saved to ${result.path}`)
    else if (result.reason !== 'canceled') toast('Could not export this note', 'error')
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not export', 'error')
  }
}

function NoteDetail({ note }: { note: Note }) {
  const [tab, setTab] = useState<'notes' | 'transcript'>('notes')
  const [title, setTitle] = useState(note.title)
  const [segments, setSegments] = useState<TranscriptSegment[] | null>(null)
  const liveSegments = useStore((s) => s.liveSegments)
  const livePartials = useStore((s) => s.livePartials)
  const levels = useStore((s) => s.levels)
  const transcriptVersion = useStore((s) => s.transcriptVersion)
  const capture = useStore((s) => s.capture)
  const summaryStream = useStore((s) => s.summaryStream)
  const [summarizing, setSummarizing] = useState(false)
  const [langView, setLangView] = useState<'orig' | 'en' | 'es'>('orig')
  const [translation, setTranslation] = useState<{
    summary: string | null
    segments: Record<string, string>
    languages: string[]
  } | null>(null)
  const [translating, setTranslating] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const translateProgress = useStore((s) => s.translateProgress)
  const progressHere = translateProgress && translateProgress.noteId === note.id ? translateProgress : null
  const isLiveHere = !!capture?.active && capture.noteId === note.id
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const [pinned, setPinned] = useState(true)

  useEffect(() => {
    let live = true
    const lang = langView === 'orig' ? '' : langView
    void api
      ?.getTranslation?.(note.id, (lang || 'en') as 'en' | 'es')
      .then((result) => {
        if (!live || !result) return
        const map: Record<string, string> = {}
        for (const row of result.segments) map[row.segmentId] = row.text
        setTranslation({ summary: result.summary, segments: map, languages: result.languages })
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [note.id, langView, transcriptVersion])

  async function removeNote(id: string): Promise<void> {
    setConfirmDelete(false)
    try {
      await api?.deleteNote?.(id)
      store.set({ selectedNoteId: null })
      toast('Note deleted', 'success')
      refreshNotes()
    } catch (error) {
      toast(reportError('delete', error, store.get().settings.engines.llm.engine), 'error')
    }
  }

  async function translate(lang: 'en' | 'es'): Promise<void> {
    if (translating) return
    setTranslating(lang)
    try {
      const result = await api?.translateNote?.(note.id, lang)
      const lines = result?.lines ?? 0
      const summary = !!result?.summary
      if (lines === 0 && !summary) {
        toast('Nothing to translate in this note yet — record a meeting or generate notes first.', 'error')
        return
      }
      setLangView(lang)
      // A note without a summary has nothing to show on the Notes tab, so open
      // the transcript where the translated lines actually are.
      if (!summary && lines > 0) setTab('transcript')
      const parts: string[] = []
      if (summary) parts.push('notes')
      if (lines > 0) parts.push(`${lines} transcript ${lines === 1 ? 'line' : 'lines'}`)
      toast(`${lang === 'es' ? 'Traducido' : 'Translated'}: ${parts.join(' + ')}`, 'success')
    } catch (error) {
      toast(reportError('translate', error, store.get().settings.engines.llm.engine), 'error')
    } finally {
      setTranslating(null)
    }
  }

  async function generate() {
    if (summarizing) return
    setSummarizing(true)
    setTab('notes')
    try {
      await api.summarizeNote(note.id)
    } catch (error) {
      toast(reportError('summarize', error, store.get().settings.engines.llm.engine), 'error')
    } finally {
      setSummarizing(false)
    }
  }

  useEffect(() => setTitle(note.title), [note.id, note.title])

  useEffect(() => {
    let cancelled = false
    setSegments(null)
    void api
      ?.listTranscript?.(note.id)
      .then((rows) => {
        if (!cancelled) setSegments(rows)
      })
      .catch(() => {
        if (!cancelled) setSegments([])
      })
    return () => {
      cancelled = true
    }
  }, [note.id, transcriptVersion])

  const commitTitle = () => {
    if (title !== note.title) void api?.updateNote?.(note.id, { title })
  }

  const merged = useMemo(() => {
    const base = segments ?? []
    if (!isLiveHere) return base
    return base.concat(liveSegments).concat(livePartials)
  }, [segments, liveSegments, livePartials, isLiveHere])

  const partialText = livePartials.map((row) => row.text).join('|')

  // Keep the newest line in view unless the reader has scrolled up.
  useEffect(() => {
    const element = bodyRef.current
    if (!element || tab !== 'transcript' || !pinned) return
    element.scrollTop = element.scrollHeight
  }, [tab, pinned, merged.length, partialText, transcriptVersion])

  // Opening a transcript (or another meeting) starts pinned to the newest line.
  useEffect(() => {
    if (tab === 'transcript') setPinned(true)
  }, [tab, note.id])

  return html`<div class="detail__inner">
    <div class="detail__head">
      <input
        class="detail__title"
        value=${title}
        onInput=${(e: Event) => setTitle((e.target as HTMLInputElement).value)}
        onBlur=${commitTitle}
        onKeyDown=${(e: KeyboardEvent) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
      />
      <div class="detail__meta">
        <span>${formatDateTime(note.startedAt ?? note.createdAt)}</span>
        ${note.attendees.length > 0
          ? html`<span class="dot-sep"></span>
              <span><${Icon} name="users" size=${13} /> ${note.attendees.map((a) => a.name).join(', ')}</span>`
          : null}
        ${isLiveHere
          ? html`<span class="dot-sep"></span>
              <span class="badge badge--live"><span class="dot"></span>Recording</span>
              <span class="level" title="Microphone level">
                <span class="level__bar" style=${`width:${Math.round(Math.min(1, levels.mic * 3) * 100)}%`}></span>
              </span>
              <span class="muted"
                >${merged.length} segment${merged.length === 1 ? '' : 's'}${capture?.processing
                  ? ' · transcribing…'
                  : ''}</span
              >
              <button
                class="btn btn--ghost btn--sm"
                title="Open the floating caption window (Ctrl + Alt + L)"
                onClick=${() => void api.showCaptions?.()}
              >
                <${Icon} name="captions" size=${13} /> Captions
              </button>`
          : null}
      </div>
      <div class="tabs">
        <button
          class=${'tab' + (tab === 'notes' ? ' is-active' : '')}
          onClick=${() => setTab('notes')}
        >
          Notes
        </button>
        <button
          class=${'tab' + (tab === 'transcript' ? ' is-active' : '')}
          onClick=${() => setTab('transcript')}
        >
          Transcript
        </button>
        <span class="tabs__spacer"></span>
        <button class="btn btn--ghost btn--sm" onClick=${() => void copyNote(note)}>
          <${Icon} name="copy" size=${14} /> Copy
        </button>
        <details class="menu">
          <summary class="btn btn--ghost btn--sm"><${Icon} name="download" size=${14} /> Export</summary>
          <div class="menu__list">
            ${(['md', 'txt', 'srt', 'vtt'] as const).map(
              (format) => html`<button class="menu__item" onClick=${() => void exportAs(note, format)}>
                ${formatLabel(format)}
              </button>`
            )}
            <button class="menu__item" onClick=${() => api?.openExportDir?.()}>Open export folder</button>
          </div>
        </details>
        <details class="menu">
          <summary class="btn btn--ghost btn--sm">
            <${Icon} name="globe" size=${14} />
            ${progressHere && progressHere.total > 0
              ? `Translating ${progressHere.done}/${progressHere.total}…`
              : translating
                ? 'Translating…'
                : 'Translate'}
          </summary>
          <div class="menu__list">
            <button class="menu__item" disabled=${!!translating} onClick=${() => void translate('en')}>
              English
            </button>
            <button class="menu__item" disabled=${!!translating} onClick=${() => void translate('es')}>
              Español
            </button>
          </div>
        </details>
        <button class="btn btn--ghost btn--sm" disabled=${summarizing} onClick=${() => void generate()}>
          <${Icon} name="sparkle" size=${14} />
          ${summarizing ? 'Drafting…' : note.summary ? 'Regenerate' : 'Generate notes'}
        </button>
        <details class="menu menu--end">
          <summary class="btn btn--ghost btn--icon btn--sm" title="More actions">
            <${Icon} name="trash" size=${14} />
          </summary>
          <div class="menu__list">
            <button
              class="menu__item menu__item--danger"
              onClick=${(event: Event) => {
                setConfirmDelete(true)
                ;((event.currentTarget as HTMLElement).closest('details') as HTMLDetailsElement | null)?.removeAttribute('open')
              }}
            >
              Delete note
            </button>
          </div>
        </details>
      </div>
    </div>
    ${confirmDelete
      ? html`<div class="confirmbar">
          <span>Delete this note? Its transcript, notes and live answers go with it.</span>
          <button class="btn btn--sm btn--danger" onClick=${() => void removeNote(note.id)}>Delete</button>
          <button class="btn btn--sm btn--ghost" onClick=${() => setConfirmDelete(false)}>Cancel</button>
        </div>`
      : null}
    <div
      class="detail__body"
      ref=${(element: HTMLDivElement | null) => {
        bodyRef.current = element
      }}
      onScroll=${(event: Event) => {
        const element = event.currentTarget as HTMLDivElement
        const distance = element.scrollHeight - element.scrollTop - element.clientHeight
        setPinned(distance < 140)
      }}
    >
      ${translation && translation.languages.length > 0
        ? html`<div class="langchips">
            <button
              class=${'chip ' + (langView === 'orig' ? 'chip--active' : '')}
              onClick=${() => setLangView('orig')}
            >
              Original
            </button>
            ${translation.languages.map(
              (lang) => html`<button
                class=${'chip ' + (langView === lang ? 'chip--active' : '')}
                onClick=${() => setLangView(lang as 'en' | 'es')}
              >
                ${lang === 'es' ? 'Español' : 'English'}
              </button>`
            )}
          </div>`
        : null}
      ${tab === 'notes'
        ? html`<article class="prose">
            ${summaryStream && summarizing
              ? renderMarkdown(summaryStream)
              : renderMarkdown(
                  (langView !== 'orig' && translation?.summary) ||
                    note.summary ||
                    'No notes yet. Record a meeting, then press Generate notes.'
                )}
          </article>`
        : html`<${Transcript}
            segments=${merged}
            noteId=${note.id}
            translations=${langView === 'orig' ? null : translation?.segments ?? null}
          />`}
      ${tab === 'transcript' && !pinned
        ? html`<div class="detail__foot">
            <button
              class="jump-latest"
              onClick=${() => {
                setPinned(true)
                const element = bodyRef.current
                if (element) element.scrollTop = element.scrollHeight
              }}
            >
              ↓ Jump to latest
            </button>
          </div>`
        : null}
    </div>
  </div>`
}

function Transcript({
  segments,
  noteId,
  translations
}: {
  segments: TranscriptSegment[] | null
  noteId: string
  translations?: Record<string, string> | null
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftText, setDraftText] = useState('')
  const [renamingFrom, setRenamingFrom] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')

  if (segments === null) return html`<div class="empty"><p class="muted">${t('Loading transcript…')}</p></div>`
  if (segments.length === 0)
    return html`<div class="empty"><p class="muted">${t('No transcript captured for this note yet.')}</p></div>`

  async function commitText(segment: TranscriptSegment): Promise<void> {
    setEditingId(null)
    const text = draftText.trim()
    if (!text || text === segment.text) return
    await api?.updateSegment?.(segment.id, { text })
    store.set({ transcriptVersion: store.get().transcriptVersion + 1 })
    toast('Transcript line saved', 'success')
  }

  async function commitSpeaker(from: string): Promise<void> {
    setRenamingFrom(null)
    const to = renameValue.trim()
    if (!to || to === from) return
    await api?.renameSpeaker?.(noteId, from, to)
    store.set({ transcriptVersion: store.get().transcriptVersion + 1 })
    toast(`Renamed ${from} to ${to}`, 'success')
  }

  return html`<div class="transcript">
    ${segments.map((segment, index) => {
      const previous = segments[index - 1]
      const sameSpeaker = previous && previous.speaker === segment.speaker
      const name = segment.speaker ?? 'Unknown speaker'
      const provisional = !segment.isFinal
      return html`<div class=${'segment' + (sameSpeaker ? ' segment--cont' : '') + (provisional ? ' segment--partial' : '')}>
        ${sameSpeaker
          ? null
          : html`<div class="segment__head">
              <span class="segment__avatar">${name.slice(0, 1).toUpperCase()}</span>
              ${renamingFrom === name
                ? html`<input
                    class="input input--inline"
                    value=${renameValue}
                    onInput=${(e: Event) => setRenameValue((e.target as HTMLInputElement).value)}
                    onBlur=${() => void commitSpeaker(name)}
                    onKeyDown=${(e: KeyboardEvent) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                      if (e.key === 'Escape') setRenamingFrom(null)
                    }}
                  />`
                : html`<button
                    class="segment__speaker"
                    title="Rename this speaker everywhere in this note"
                    onClick=${() => {
                      setRenamingFrom(name)
                      setRenameValue(name)
                    }}
                  >
                    ${name}
                  </button>`}
              <span class="segment__time">${formatTimestamp(segment.startMs)}</span>
            </div>`}
        ${editingId === segment.id
          ? html`<textarea
              class="input segment__edit"
              value=${draftText}
              onInput=${(e: Event) => setDraftText((e.target as HTMLTextAreaElement).value)}
              onBlur=${() => void commitText(segment)}
              onKeyDown=${(e: KeyboardEvent) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  ;(e.target as HTMLTextAreaElement).blur()
                }
                if (e.key === 'Escape') setEditingId(null)
              }}
            />`
          : provisional
            ? html`<p class="segment__text">${translations?.[segment.id] ?? segment.text}</p>`
            : html`<p
                class="segment__text segment__text--editable"
                title="Click to fix this line"
                onClick=${() => {
                  setEditingId(segment.id)
                  setDraftText(segment.text)
                }}
              >
                ${translations?.[segment.id] ?? segment.text}
              </p>`}
      </div>`
    })}
  </div>`
}

function formatLabel(format: 'md' | 'txt' | 'srt' | 'vtt'): string {
  if (format === 'md') return 'Markdown (.md)'
  if (format === 'txt') return 'Plain text (.txt)'
  return format === 'srt' ? 'Subtitles (.srt)' : 'Subtitles (.vtt)'
}

async function exportAs(note: Note, format: 'md' | 'txt' | 'srt' | 'vtt'): Promise<void> {
  try {
    const file = await api?.exportAs?.(note.id, format)
    if (file) toast(`Saved to ${file}`)
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not export', 'error')
  }
}
function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** Very small markdown subset: headings, bullets, bold, italics, paragraphs. */
function renderMarkdown(source: string) {
  const blocks: unknown[] = []
  const lines = source.split(/\r?\n/)
  let list: string[] = []

  const flushList = () => {
    if (list.length === 0) return
    blocks.push(html`<ul>${list.map((item) => html`<li>${inline(item)}</li>`)}</ul>`)
    list = []
  }

  for (const raw of lines) {
    const line = raw.trimEnd()
    const task = /^\s*[-*]\s+\[([ xX]?)\]\s+(.*)$/.exec(line)
    if (task) {
      flushList()
      const checked = task[1].toLowerCase() === 'x'
      blocks.push(html`<div class=${'md-task' + (checked ? ' is-done' : '')}>
        <span class="md-task__box" aria-hidden="true">${checked ? '✓' : ''}</span>
        <span class="md-task__text">${inline(task[2])}</span>
      </div>`)
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      list.push(line.replace(/^\s*[-*]\s+/, ''))
      continue
    }
    flushList()
    if (line.trim() === '') continue
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      blocks.push(html`<div class=${'md-h md-h' + level}>${inline(heading[2])}</div>`)
      continue
    }
    blocks.push(html`<p>${inline(line)}</p>`)
  }
  flushList()
  return blocks
}

function inline(text: string) {
  const nodes: unknown[] = []
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    const token = match[0]
    if (token.startsWith('**')) nodes.push(html`<strong>${token.slice(2, -2)}</strong>`)
    else if (token.startsWith('`')) nodes.push(html`<code>${token.slice(1, -1)}</code>`)
    else nodes.push(html`<em>${token.slice(1, -1)}</em>`)
    last = match.index + token.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

async function refreshNotes() {
  if (!api?.listNotes) return
  try {
    const notes = await api.listNotes()
    store.set({ notes })
  } catch (error) {
    toast(`Could not load notes: ${(error as Error).message}`, 'error')
  }
}

async function newNote() {
  if (!api?.createNote) {
    toast('Note storage is not wired up yet', 'error')
    return
  }
  try {
    const note = await api.createNote({ title: 'Untitled note', source: 'manual' })
    const notes = await api.listNotes()
    store.set({ notes, selectedNoteId: note.id })
  } catch (error) {
    toast(`Could not create note: ${(error as Error).message}`, 'error')
  }
}






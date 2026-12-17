import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type {
  AppSettings,
  Attendee,
  ChatMessage,
  LiveAnswer,
  Note,
  NoteSource,
  Pad,
  SearchHit,
  TranscriptSegment
} from '@shared/types'

interface SegmentRow {
  id: string
  note_id: string
  start_ms: number
  end_ms: number
  text: string
  speaker: string | null
  is_final: number
}

interface ChatRow {
  id: string
  chat_id: string
  role: string
  content: string
  created_at: number
}

interface NoteRow {
  id: string
  title: string
  created_at: number
  updated_at: number
  started_at: number | null
  ended_at: number | null
  source: string
  attendees: string
  calendar_event_id: string | null
  folder_id: string | null
  summary: string
  private_notes: string
  public_notes: string
  tags: string
  deleted_at: number | null
  transcript_deleted_at: number | null
  is_live: number
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  source TEXT NOT NULL DEFAULT 'meeting',
  attendees TEXT NOT NULL DEFAULT '[]',
  calendar_event_id TEXT,
  folder_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  private_notes TEXT NOT NULL DEFAULT '',
  public_notes TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  deleted_at INTEGER,
  transcript_deleted_at INTEGER,
  is_live INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS notes_created_idx ON notes (created_at DESC);

CREATE TABLE IF NOT EXISTS pads (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS pads_updated_idx ON pads (updated_at DESC);
CREATE INDEX IF NOT EXISTS notes_deleted_idx ON notes (deleted_at);

CREATE TABLE IF NOT EXISTS transcript_segments (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  speaker TEXT,
  is_final INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS segments_note_idx ON transcript_segments (note_id, start_ms);

CREATE TABLE IF NOT EXISTS segment_translations (
  segment_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (segment_id, lang)
);

CREATE TABLE IF NOT EXISTS note_translations (
  note_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (note_id, lang)
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  note_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  citations TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS live_answers (
  id TEXT PRIMARY KEY,
  note_id TEXT REFERENCES notes (id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  latency_ms INTEGER,
  source TEXT NOT NULL DEFAULT 'auto'
);

CREATE INDEX IF NOT EXISTS live_answers_note_idx ON live_answers (note_id, created_at DESC);

CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  built_in INTEGER NOT NULL DEFAULT 0,
  applies_to TEXT NOT NULL DEFAULT 'note',
  output_kind TEXT NOT NULL DEFAULT 'replace-summary',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  note_id UNINDEXED,
  title,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);
`

function now(): number {
  return Date.now()
}

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at ?? undefined,
    endedAt: row.ended_at ?? undefined,
    source: row.source as NoteSource,
    attendees: JSON.parse(row.attendees) as Attendee[],
    calendarEventId: row.calendar_event_id ?? undefined,
    folderId: row.folder_id ?? undefined,
    summary: row.summary,
    privateNotes: row.private_notes,
    publicNotes: row.public_notes,
    tags: JSON.parse(row.tags) as string[],
    deletedAt: row.deleted_at ?? undefined,
    transcriptDeletedAt: row.transcript_deleted_at ?? undefined,
    isLive: row.is_live === 1
  }
}

export class Store {
  readonly db: Database.Database
  private ftsReady = false
  private ftsDirty = true

  /** Full-text index over title + notes + transcript; lazily rebuilt after writes. */
  private ensureFts(): boolean {
    if (!this.ftsReady) {
      try {
        this.db.prepare('SELECT count(*) FROM notes_fts').get()
        this.ftsReady = true
      } catch {
        this.ftsReady = false
        return false
      }
    }
    if (!this.ftsDirty) return true
    try {
      const rows = this.db
        .prepare(
          `SELECT n.id, n.title, n.summary, n.private_notes, n.public_notes, n.tags,
                  COALESCE((SELECT group_concat(s.speaker || ': ' || s.text, char(10))
                              FROM transcript_segments s WHERE s.note_id = n.id), '') AS transcript
             FROM notes n WHERE n.deleted_at IS NULL`
        )
        .all() as { id: string; title: string; summary: string; private_notes: string; public_notes: string; tags: string; transcript: string }[]
      const insert = this.db.prepare('INSERT INTO notes_fts (note_id, title, body) VALUES (?, ?, ?)')
      const rebuild = this.db.transaction(() => {
        this.db.exec('DELETE FROM notes_fts')
        for (const row of rows) {
          const body = [row.summary, row.private_notes, row.public_notes, row.transcript].filter(Boolean).join('\n')
          insert.run(row.id, row.title, body)
        }
      })
      rebuild()
      this.ftsDirty = false
      return true
    } catch {
      return false
    }
  }

  /** FTS5 search with highlighted snippets; falls back to LIKE when FTS is unavailable. */
  searchNotes(query: string, limit = 50): SearchHit[] {
    const trimmed = query.trim()
    if (!trimmed) return []
    if (this.ensureFts()) {
      const match = trimmed
        .split(/\s+/)
        .map((word) => `"${word.replace(/"/g, '""')}"*`)
        .join(' ')
      try {
        const rows = this.db
          .prepare(
            `SELECT note_id, title,
                    snippet(notes_fts, 1, '', '', ' … ', 12) AS title_snip,
                    snippet(notes_fts, 2, '', '', ' … ', 18) AS body_snip
               FROM notes_fts WHERE notes_fts MATCH ? ORDER BY rank LIMIT ?`
          )
          .all(match, limit) as { note_id: string; title: string; title_snip: string; body_snip: string }[]
        return rows.map((row) => ({
          noteId: row.note_id,
          title: row.title,
          snippet: (row.body_snip || row.title_snip || '').replace(/\s+/g, ' ').trim(),
          where: row.body_snip ? 'transcript' : 'title'
        }))
      } catch {
        /* fall through to LIKE */
      }
    }
    const like = `%${trimmed.replace(/[%_]/g, (ch) => `\\${ch}`)}%`
    const rows = this.db
      .prepare(
        `SELECT id, title, summary FROM notes
          WHERE deleted_at IS NULL AND (title LIKE @like ESCAPE '\\' OR summary LIKE @like ESCAPE '\\')
          ORDER BY COALESCE(started_at, created_at) DESC LIMIT @limit`
      )
      .all({ like, limit }) as { id: string; title: string; summary: string }[]
    return rows.map((row) => ({ noteId: row.id, title: row.title, snippet: row.summary.slice(0, 160), where: 'notes' }))
  }

  constructor(file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    this.db = new Database(file)
    this.db.exec(SCHEMA)
    this.migrate()
  }

  /**
   * Schema fixes for databases written by earlier builds. Every step is
   * idempotent so it is safe to run on every open.
   */
  private migrate(): void {
    const columns = this.db.prepare('PRAGMA table_info(chats)').all() as { name: string }[]
    if (!columns.some((column) => column.name === 'note_id')) {
      this.db.exec('ALTER TABLE chats ADD COLUMN note_id TEXT')
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS chats_note_idx ON chats (note_id)')
  }

  close(): void {
    this.db.close()
  }

  // ---------------------------------------------------------------- notes ---
  listNotes(query?: string): Note[] {
    const trimmed = (query ?? '').trim()
    if (!trimmed) {
      const rows = this.db
        .prepare('SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY COALESCE(started_at, created_at) DESC')
        .all() as NoteRow[]
      return rows.map(toNote)
    }
    const like = `%${trimmed.replace(/[%_]/g, (m) => `\\${m}`)}%`
    const rows = this.db
      .prepare(
        `SELECT * FROM notes
          WHERE deleted_at IS NULL
            AND (title LIKE @like ESCAPE '\\' OR summary LIKE @like ESCAPE '\\' OR private_notes LIKE @like ESCAPE '\\' OR attendees LIKE @like ESCAPE '\\')
          ORDER BY COALESCE(started_at, created_at) DESC`
      )
      .all({ like }) as NoteRow[]
    return rows.map(toNote)
  }

  getNote(id: string): Note | null {
    const row = this.db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as NoteRow | undefined
    return row ? toNote(row) : null
  }

  createNote(input: Partial<Note> = {}): Note {
    const timestamp = now()
    const note: Note = {
      id: input.id ?? crypto.randomUUID(),
      title: input.title ?? '',
      createdAt: input.createdAt ?? timestamp,
      updatedAt: timestamp,
      startedAt: input.startedAt ?? timestamp,
      endedAt: input.endedAt,
      source: input.source ?? 'manual',
      attendees: input.attendees ?? [],
      calendarEventId: input.calendarEventId,
      folderId: input.folderId,
      summary: input.summary ?? '',
      privateNotes: input.privateNotes ?? '',
      publicNotes: input.publicNotes ?? '',
      tags: input.tags ?? [],
      isLive: input.isLive ?? false
    }
    this.db
      .prepare(
        `INSERT INTO notes (id, title, created_at, updated_at, started_at, ended_at, source, attendees,
            calendar_event_id, folder_id, summary, private_notes, public_notes, tags, is_live)
         VALUES (@id, @title, @createdAt, @updatedAt, @startedAt, @endedAt, @source, @attendees,
            @calendarEventId, @folderId, @summary, @privateNotes, @publicNotes, @tags, @isLive)`
      )
      .run({
        id: note.id,
        title: note.title,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        startedAt: note.startedAt ?? null,
        endedAt: note.endedAt ?? null,
        source: note.source,
        attendees: JSON.stringify(note.attendees),
        calendarEventId: note.calendarEventId ?? null,
        folderId: note.folderId ?? null,
        summary: note.summary,
        privateNotes: note.privateNotes,
        publicNotes: note.publicNotes,
        tags: JSON.stringify(note.tags),
        isLive: note.isLive ? 1 : 0
      })
    return note
  }

  updateNote(id: string, patch: Partial<Note>): Note {
    const current = this.getNote(id)
    if (!current) throw new Error(`Note ${id} not found`)
    const next: Note = { ...current, ...patch, id, updatedAt: now() }
    this.db
      .prepare(
        `UPDATE notes SET title=@title, updated_at=@updatedAt, started_at=@startedAt, ended_at=@endedAt,
            source=@source, attendees=@attendees, calendar_event_id=@calendarEventId, folder_id=@folderId,
            summary=@summary, private_notes=@privateNotes, public_notes=@publicNotes, tags=@tags, is_live=@isLive
          WHERE id=@id`
      )
      .run({
        id,
        title: next.title,
        updatedAt: next.updatedAt,
        startedAt: next.startedAt ?? null,
        endedAt: next.endedAt ?? null,
        source: next.source,
        attendees: JSON.stringify(next.attendees),
        calendarEventId: next.calendarEventId ?? null,
        folderId: next.folderId ?? null,
        summary: next.summary,
        privateNotes: next.privateNotes,
        publicNotes: next.publicNotes,
        tags: JSON.stringify(next.tags),
        isLive: next.isLive ? 1 : 0
      })
    return next
  }

  deleteNote(id: string): void {
    this.db.prepare('UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), id)
    this.ftsDirty = true
  }

  // ------------------------------------------------------------ transcripts ---
  /* ---------------------------------- translations ------------------------- */

  saveSegmentTranslations(rows: Array<{ segmentId: string; lang: string; text: string }>): void {
    const stmt = this.db.prepare(
      'INSERT INTO segment_translations (segment_id, lang, text) VALUES (?, ?, ?) ' +
        'ON CONFLICT(segment_id, lang) DO UPDATE SET text = excluded.text'
    )
    const run = this.db.transaction((items: typeof rows) => {
      for (const item of items) stmt.run(item.segmentId, item.lang, item.text)
    })
    run(rows)
  }

  listSegmentTranslations(noteId: string, lang: string): Array<{ segmentId: string; text: string }> {
    return this.db
      .prepare(
        'SELECT s.id AS segmentId, t.text AS text FROM transcript_segments s ' +
          'JOIN segment_translations t ON t.segment_id = s.id AND t.lang = ? ' +
          'WHERE s.note_id = ? ORDER BY s.start_ms ASC'
      )
      .all(lang, noteId) as Array<{ segmentId: string; text: string }>
  }

  saveNoteTranslation(noteId: string, lang: string, text: string): void {
    this.db
      .prepare(
        'INSERT INTO note_translations (note_id, lang, text) VALUES (?, ?, ?) ' +
          'ON CONFLICT(note_id, lang) DO UPDATE SET text = excluded.text'
      )
      .run(noteId, lang, text)
  }

  getNoteTranslation(noteId: string, lang: string): string | null {
    const row = this.db
      .prepare('SELECT text FROM note_translations WHERE note_id = ? AND lang = ?')
      .get(noteId, lang) as { text: string } | undefined
    return row?.text ?? null
  }

  translationLanguages(noteId: string): string[] {
    // A note can carry a translated summary, a translated transcript, or both:
    // the language chips must appear for either, or a transcript-only note looks
    // like the translation never happened.
    const rows = this.db
      .prepare(
        'SELECT lang FROM note_translations WHERE note_id = ? ' +
          'UNION ' +
          'SELECT t.lang FROM segment_translations t ' +
          'JOIN transcript_segments s ON s.id = t.segment_id WHERE s.note_id = ?'
      )
      .all(noteId, noteId) as Array<{ lang: string }>
    return rows.map((row) => row.lang)
  }
  appendSegment(noteId: string, segment: TranscriptSegment): void {
    this.db
      .prepare(
        `INSERT INTO transcript_segments (id, note_id, speaker, text, start_ms, end_ms, is_final)
         VALUES (@id, @noteId, @speaker, @text, @startMs, @endMs, @isFinal)`
      )
      .run({
        id: segment.id,
        noteId,
        speaker: segment.speaker,
        text: segment.text,
        startMs: segment.startMs,
        endMs: segment.endMs,
        isFinal: segment.isFinal === false ? 0 : 1
      })
  }

  /** Rewrite one transcript line (ASR fixes) or move it to another speaker. */
  updateSegment(id: string, patch: { text?: string; speaker?: string }): void {
    const current = this.db.prepare('SELECT * FROM transcript_segments WHERE id = ?').get(id) as SegmentRow | undefined
    if (!current) return
    this.db
      .prepare('UPDATE transcript_segments SET text = ?, speaker = ? WHERE id = ?')
      .run(patch.text ?? current.text, patch.speaker ?? current.speaker, id)
    this.ftsDirty = true
  }

  /** Rename every line spoken by `from` inside one note. */
  renameSpeaker(noteId: string, from: string, to: string): number {
    const info = this.db
      .prepare('UPDATE transcript_segments SET speaker = ? WHERE note_id = ? AND speaker = ?')
      .run(to, noteId, from)
    this.ftsDirty = true
    return info.changes
  }

  deleteSegment(id: string): void {
    this.db.prepare('DELETE FROM transcript_segments WHERE id = ?').run(id)
    this.ftsDirty = true
  }

  listSegments(noteId: string): TranscriptSegment[] {
    const rows = this.db
      .prepare('SELECT * FROM transcript_segments WHERE note_id = ? ORDER BY start_ms ASC')
      .all(noteId) as SegmentRow[]
    return rows.map((row) => ({
      id: row.id,
      speaker: row.speaker ?? undefined,
      text: row.text,
      startMs: row.start_ms,
      endMs: row.end_ms,
      isFinal: row.is_final === 1
    }))
  }

  // ------------------------------------------------------------------ chat ---
  private chatForNote(noteId: string): string {
    const existing = this.db.prepare('SELECT id FROM chats WHERE note_id = ? ORDER BY created_at ASC LIMIT 1').get(noteId) as
      | { id: string }
      | undefined
    if (existing) return existing.id
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO chats (id, note_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, noteId, 'Chat', now(), now())
    return id
  }

  listChatMessages(noteId: string): ChatMessage[] {
    const rows = this.db
      .prepare(
        `SELECT m.* FROM chat_messages m
           JOIN chats c ON c.id = m.chat_id
          WHERE c.note_id = ?
          ORDER BY m.created_at ASC`
      )
      .all(noteId) as ChatRow[]
    return rows.map((row) => ({
      id: row.id,
      chatId: row.chat_id,
      role: row.role as ChatMessage['role'],
      content: row.content,
      createdAt: row.created_at
    }))
  }

  appendChatMessage(noteId: string, role: ChatMessage['role'], content: string): ChatMessage {
    const chatId = this.chatForNote(noteId)
    const message: ChatMessage = { id: randomUUID(), chatId, role, content, createdAt: now() }
    this.db
      .prepare('INSERT INTO chat_messages (id, chat_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(message.id, chatId, role, content, message.createdAt)
    this.db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now(), chatId)
    return message
  }

  clearChat(noteId: string): void {
    this.db
      .prepare('DELETE FROM chat_messages WHERE chat_id IN (SELECT id FROM chats WHERE note_id = ?)')
      .run(noteId)
  }

  // ----------------------------------------------------------- live answers ---
  appendLiveAnswer(input: {
    noteId: string | null
    question: string
    answer: string
    latencyMs?: number
    source: 'auto' | 'manual'
  }): LiveAnswer {
    const answer: LiveAnswer = {
      id: randomUUID(),
      noteId: input.noteId,
      question: input.question,
      answer: input.answer,
      createdAt: now(),
      latencyMs: input.latencyMs,
      source: input.source
    }
    this.db
      .prepare(
        `INSERT INTO live_answers (id, note_id, question, answer, created_at, latency_ms, source)
         VALUES (@id, @noteId, @question, @answer, @createdAt, @latencyMs, @source)`
      )
      .run({
        id: answer.id,
        noteId: answer.noteId,
        question: answer.question,
        answer: answer.answer,
        createdAt: answer.createdAt,
        latencyMs: answer.latencyMs ?? null,
        source: answer.source
      })
    return answer
  }

  listLiveAnswers(noteId: string | null, limit = 200): LiveAnswer[] {
    const rows = (
      noteId
        ? this.db
            .prepare('SELECT * FROM live_answers WHERE note_id = ? ORDER BY created_at DESC LIMIT ?')
            .all(noteId, limit)
        : this.db.prepare('SELECT * FROM live_answers ORDER BY created_at DESC LIMIT ?').all(limit)
    ) as Array<{
      id: string
      note_id: string | null
      question: string
      answer: string
      created_at: number
      latency_ms: number | null
      source: string
    }>
    return rows.map((row) => ({
      id: row.id,
      noteId: row.note_id,
      question: row.question,
      answer: row.answer,
      createdAt: row.created_at,
      latencyMs: row.latency_ms ?? undefined,
      source: row.source === 'manual' ? 'manual' : 'auto'
    }))
  }

  clearLiveAnswers(noteId: string | null): void {
    if (noteId) this.db.prepare('DELETE FROM live_answers WHERE note_id = ?').run(noteId)
    else this.db.prepare('DELETE FROM live_answers').run()
  }

  // ------------------------------------------------------------- settings ---
  getSetting<T>(key: string): T | null {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
    if (!row) return null
    try {
      return JSON.parse(row.value) as T
    } catch {
      return null
    }
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value))
  }

  getSettings(defaults: AppSettings): AppSettings {
    const stored = this.getSetting<Partial<AppSettings>>('settings')
    if (!stored) return defaults
    return {
      ...defaults,
      ...stored,
      engines: {
        ...defaults.engines,
        ...(stored.engines ?? {}),
        asr: { ...defaults.engines.asr, ...(stored.engines?.asr ?? {}) },
        llm: { ...defaults.engines.llm, ...(stored.engines?.llm ?? {}) },
        summarizerLlm: stored.engines?.summarizerLlm ?? defaults.engines.summarizerLlm
      }
    }
  }

  saveSettings(settings: AppSettings): AppSettings {
    this.setSetting('settings', settings)
    return settings
  }
  // ------------------------------------------------------------------ pads ---
  listPads(): Pad[] {
    const rows = this.db
      .prepare('SELECT * FROM pads ORDER BY updated_at DESC')
      .all() as Array<{ id: string; title: string; body: string; created_at: number; updated_at: number }>
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
  }

  getPad(id: string): Pad | null {
    const row = this.db.prepare('SELECT * FROM pads WHERE id = ?').get(id) as
      | { id: string; title: string; body: string; created_at: number; updated_at: number }
      | undefined
    if (!row) return null
    return {
      id: row.id,
      title: row.title,
      body: row.body,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  createPad(input: { title?: string; body?: string } = {}): Pad {
    const now = Date.now()
    const pad: Pad = {
      id: randomUUID(),
      title: input.title ?? '',
      body: input.body ?? '',
      createdAt: now,
      updatedAt: now
    }
    this.db
      .prepare('INSERT INTO pads (id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(pad.id, pad.title, pad.body, pad.createdAt, pad.updatedAt)
    return pad
  }

  updatePad(id: string, patch: { title?: string; body?: string }): Pad | null {
    const current = this.getPad(id)
    if (!current) return null
    const next = {
      title: patch.title ?? current.title,
      body: patch.body ?? current.body,
      updatedAt: Date.now()
    }
    this.db
      .prepare('UPDATE pads SET title = ?, body = ?, updated_at = ? WHERE id = ?')
      .run(next.title, next.body, next.updatedAt, id)
    return { ...current, ...next }
  }

  deletePad(id: string): void {
    this.db.prepare('DELETE FROM pads WHERE id = ?').run(id)
  }
}



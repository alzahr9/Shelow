import path from 'node:path'
import fs from 'node:fs'
import http from 'node:http'
import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, session, shell } from 'electron'
import { pathToFileURL } from 'node:url'
import type { AiEvent, AppInfo, AppSettings, CaptureSource, CaptureStartOptions, Note, TranscriptSegment } from '@shared/types'
import { Store } from './db'
import { AiService, REMOTE_PRESETS, modelForEngine } from './ai/service'
import { Recorder } from './pipeline'
import { initLog } from './log'
import { runProbe } from './probe'
import { runSelfTest } from './selftest'
import { defaultSettings } from './settings'
import {
  captionsVisible,
  captionsWindow,
  destroyCaptions,
  hideCaptions,
  initCaptions,
  showCaptions,
  toggleCaptions
} from './captions'
import { resizeCaptions, captionsStyle } from './captions'
import { openLiveCaptions, liveCaptionsAvailable } from './engines/live-captions'

function clampOpacity(value: number | undefined): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : 0.62
  return Math.min(1, Math.max(0.25, numeric))
}
import { translateNote, type TranslateLang } from './ai/translate'
import { LiveAnswerer } from './ai/live'
import { runAudioDiag } from './audio-diag'
import { downloadModel, listModels, modelPath } from './models'
import { killRunningServers, whisperBinary } from './engines/runtime'
import { spawn } from 'node:child_process'

const recorder = new Recorder()
// The tail of a recording finishes in the background, so summarise when it lands
// instead of at stop time (stopping must stay instant).
recorder.onBatchComplete = (noteId) => {
  const segments = getStore().listSegments(noteId)
  console.log(`[capture] background pass finished (${segments.length} segments)`)
  if (segments.length === 0) return
  if (!getStore().getSettings(defaultSettings).autoSummarize) return
  void getAi()
    .summarizeNote(noteId)
    .catch((error) => console.error('[capture] auto-summary failed', error))
}

// Live notes: while a meeting is recording, redraft the note every few finalized
// segments so the document fills in as the conversation happens.
let liveDraftInFlight = false
// Live answers: every final line goes to the copilot, which decides on its own
// whether the other side just asked a question worth answering.
recorder.onSegment = (noteId, segment) => {
  getLive().ingest(segment)
  const settings = getStore().getSettings(defaultSettings)
  if (!settings.liveNotes || liveDraftInFlight) return
  const count = getStore().listSegments(noteId).length
  if (count < 3 || count % 3 !== 0) return
  liveDraftInFlight = true
  void getAi()
    .summarizeNote(noteId)
    .catch(() => undefined)
    .finally(() => {
      liveDraftInFlight = false
    })
}

let ai: AiService | null = null

/** The AI service is created lazily because it needs the store, which opens later. */
function sendAi(event: AiEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('ai:event', event)
  }
}

function getAi(): AiService {
  if (!ai) {
    ai = new AiService(
      getStore(),
      () => getStore().getSettings(defaultSettings),
      (event) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.webContents.send('ai:event', event)
        }
      }
    )
  }
  return ai
}

let live: LiveAnswerer | null = null

/** The live copilot shares the note engine but owns its own streaming state. */
function getLive(): LiveAnswerer {
  if (!live) {
    live = new LiveAnswerer({
      store: getStore(),
      ai: getAi(),
      getSettings: () => getStore().getSettings(defaultSettings),
      getNoteId: () => recorder.current?.noteId ?? null,
      emit: (event) => sendAi(event as AiEvent),
      log: (message) => console.log(`[live] ${message}`)
    })
  }
  return live
}

// Windows GUI binaries have no console attached, so mirror every log line to a
// file when GC_LOG points at one. Makes headless verification possible.
const logFile = process.env.GC_LOG
if (logFile) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true })
    fs.writeFileSync(logFile, `--- Shelow ${new Date().toISOString()} ---\n`)
    const write = (level: string, args: unknown[]) => {
      const line = args
        .map((value) => (typeof value === 'string' ? value : safeStringify(value)))
        .join(' ')
      fs.appendFileSync(logFile, `[${level}] ${line}\n`)
    }
    console.log = (...args: unknown[]) => write('log', args)
    console.warn = (...args: unknown[]) => write('warn', args)
    console.error = (...args: unknown[]) => write('error', args)
    process.on('uncaughtException', (error) => write('fatal', [`${error?.stack ?? error}`]))
    process.on('unhandledRejection', (reason) => write('reject', [`${reason}`]))
  } catch {
    /* logging is best-effort */
  }
}

function safeStringify(value: unknown): string {
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const RENDERER_ROOT = process.env.GC_RENDERER_ROOT || path.join(__dirname, '../renderer')
const DEV_URL = process.env.ELECTRON_RENDERER_URL

/**
 * The wolf icon lives next to the executable in a portable build and next to the
 * project folder in a dev run. Windows draws the taskbar and titlebar icon from the
 * window, not from the exe, so every window has to be handed the file explicitly.
 */
function appIconPath(): string | undefined {
  const candidates = [
    path.join(path.dirname(app.getPath('exe')), 'shelow.ico'),
    path.join(app.getAppPath(), 'shelow.ico'),
    path.join(app.getAppPath(), '..', 'shelow.ico')
  ]
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch {
      /* keep looking */
    }
  }
  return undefined
}

app.setName('Shelow')

let mainWindow: BrowserWindow | null = null
let quitting = false
let store: Store | null = null

/**
 * Leaves for good. Before this, closing the main window while the caption widget
 * existed only hidden left the process (and two model servers) alive, so the next
 * launch lost the single-instance lock and quit without a window — the "open Task
 * Manager and end it" bug. Everything holding the event loop is dropped here and a
 * timer finishes the job even if a window or a child refuses to go.
 */
function quitNow(reason: string, code = 0): void {
  if (quitting) {
    app.exit(code)
    return
  }
  quitting = true
  console.log(`[quit] ${reason}`)
  try {
    void recorder.stop({ wait: false })
  } catch {
    /* nothing was recording */
  }
  try {
    killRunningServers()
  } catch {
    /* no server was up */
  }
  try {
    globalShortcut.unregisterAll()
  } catch {
    /* shortcuts may already be gone */
  }
  try {
    destroyCaptions()
  } catch {
    /* widget was never created */
  }
  try {
    store?.close()
  } catch {
    /* database already closed */
  }
  store = null
  const bail = setTimeout(() => app.exit(code), 1500)
  bail.unref?.()
  app.quit()
}

/**
 * Portable mode: if a `data` folder sits next to the executable, keep every
 * writable artifact (database, logs, model downloads) inside that folder so the
 * whole install can be moved on a USB stick and leave no trace on the host.
 */
function applyPortableMode(): void {
  try {
    const portableData = path.join(path.dirname(app.getPath('exe')), 'data')
    if (!fs.existsSync(portableData)) return
    fs.mkdirSync(portableData, { recursive: true })
    app.setPath('userData', portableData)
    console.log('[portable] user data →', portableData)
  } catch (error) {
    console.error('[portable] could not enable portable mode', error)
  }
}

applyPortableMode()

// Test hook: lets a development run use its own profile (database, logs, spool)
// while the packaged app is open, so the single-instance lock stays untouched.
if (process.env.SHELOW_USER_DATA) {
  try {
    fs.mkdirSync(process.env.SHELOW_USER_DATA, { recursive: true })
    app.setPath('userData', process.env.SHELOW_USER_DATA)
    console.log('[profile] user data →', process.env.SHELOW_USER_DATA)
  } catch (error) {
    console.error('[profile] could not use SHELOW_USER_DATA', error)
  }
}

function dbFile(): string {
  return path.join(app.getPath('userData'), 'shelow.db')
}

function getStore(): Store {
  if (!store) store = new Store(dbFile())
  return store
}

function resolveAsset(pathname: string): string | null {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '')
  const candidate = path.join(RENDERER_ROOT, relative === '' ? 'index.html' : relative)
  const normalized = path.normalize(candidate)
  if (!normalized.startsWith(path.normalize(RENDERER_ROOT))) return null
  return normalized
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm'
}

let rendererPort = 0

/**
 * The renderer is served over loopback HTTP.
 *
 * A custom `app://` scheme looked tidier, but Chromium rejects non-navigation
 * requests on it with net::ERR_UNEXPECTED here, and Electron's file:// loader
 * mangles non-ASCII install paths into U+FFFD inside the response
 * headers. A one-line localhost server avoids both: the origin is a normal
 * http://127.0.0.1:<random port> origin, so modules, CSS, workers and fetch()
 * all behave exactly as they do on the web.
 */
async function startRendererServer(): Promise<void> {
  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0]
    const file = resolveAsset(pathname)
    const debug = process.env.GC_DEBUG_PROTOCOL === '1'
    if (!file || !fs.existsSync(file)) {
      if (debug) console.log(`[http] 404 ${pathname}`)
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const data = fs.readFileSync(file)
    const type = MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
    if (debug) console.log(`[http] 200 ${pathname} → ${path.basename(file)} (${data.length} B, ${type})`)
    res.writeHead(200, {
      'content-type': type,
      'content-length': String(data.length),
      'cache-control': 'no-cache'
    })
    res.end(data)
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address && typeof address === 'object') rendererPort = address.port
      resolve()
    })
  })
  server.unref()
}

function rendererUrl(): string {
  return `http://127.0.0.1:${rendererPort}/index.html`
}
function createWindow(): void {
  const icon = appIconPath()
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 860,
    minHeight: 560,
    show: false,
    frame: false,
    ...(icon ? { icon } : {}),
    backgroundColor: '#0d0d10',
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true
    }
  })

  if (process.env.GC_DEBUG_PROTOCOL === '1') {
    const ses = win.webContents.session
    ses.webRequest.onBeforeRequest((details, callback) => {
      console.log(`[net] before ${details.method} ${details.url} (${details.resourceType})`)
      callback({})
    })
    ses.webRequest.onErrorOccurred((details) => {
      console.log(`[net] error ${details.url} → ${details.error}`)
    })
    ses.webRequest.onCompleted((details) => {
      console.log(`[net] done ${details.url} → ${details.statusCode}`)
    })
  }

  mainWindow = win

  // A missed ready-to-show used to leave the process running with no visible
  // window, which looks exactly like "the app won't open". Reveal on the first
  // signal that the page is there, and again on a deadline as a backstop.
  const reveal = (why: string): void => {
    if (quitting || win.isDestroyed() || win.isVisible()) return
    console.log(`[boot] showing window (${why})`)
    win.show()
  }
  win.once('ready-to-show', () => reveal('ready-to-show'))
  win.webContents.once('did-finish-load', () => reveal('did-finish-load'))
  const revealTimer = setTimeout(() => reveal('timeout'), 4000)
  revealTimer.unref?.()
  win.once('closed', () => clearTimeout(revealTimer))

  win.webContents.on('console-message', (...args: unknown[]) => {
    // Electron 38 passes a single event object; older signatures pass (event, level, message, line, source).
    const first = args[0] as { message?: string; level?: string; lineNumber?: number; sourceId?: string }
    if (first && typeof first === 'object' && typeof first.message === 'string') {
      console.log(`[renderer:${first.level ?? 'log'}] ${first.message} (${first.sourceId ?? ''}:${first.lineNumber ?? 0})`)
      return
    }
    const [, level, message, line, source] = args as [unknown, number, string, number, string]
    console.log(`[renderer:${['debug', 'info', 'warn', 'error'][level] ?? 'log'}] ${message} (${source}:${line})`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[renderer] crashed:', JSON.stringify(details))
  })
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[renderer] failed to load ${url}: ${code} ${description}`)
  })

  if (process.env.GC_PROBE === '1') {
    win.webContents.once('did-finish-load', () => {
      const outDir = process.env.GC_PROBE_OUT ?? path.join(app.getPath('userData'), 'screens')
      void runProbe(win, getStore(), outDir).catch((error) => {
        console.error('[probe] failed:', error)
        app.quit()
      })
    })
  } else if (process.env.GC_SMOKE === '1') {
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void win.webContents
          .executeJavaScript(`JSON.stringify({
            title: document.title,
            children: document.getElementById('root')?.childElementCount ?? -1,
            shell: !!document.querySelector('.shell'),
            railButtons: document.querySelectorAll('.rail__btn').length,
            live: !!document.querySelector('.live'),
            liveAnswerCard: !!document.querySelector('.live__card--answer'),
            liveStart: document.querySelector('.live__actions .btn')?.textContent?.trim() ?? null,
            theme: document.documentElement.dataset.theme,
            notesEmpty: !!document.querySelector('.empty--detail'),
            api: typeof window.api?.appInfo === 'function',
            errors: window.__bootErrors ?? []
          })`)
          .then((result) => {
            console.log('[smoke]', result)
            app.quit()
          })
          .catch((error) => {
            console.error('[smoke] failed:', error)
            app.quit()
          })
      }, 1200)
    })
  }

  // The X must end the process. window-all-closed never fires while the caption
  // widget is merely hidden, so the main window decides here instead.
  win.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    quitNow('main window closed')
  })
  win.on('maximize', () => win.webContents.send('window:maximized-changed', true))
  win.on('unmaximize', () => win.webContents.send('window:maximized-changed', false))
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (DEV_URL) {
    void win.loadURL(DEV_URL)
  } else {
    void win.loadURL(rendererUrl())
  }
}

function registerMediaHandlers(): void {
  const ses = session.defaultSession

  // getDisplayMedia() in the renderer: answer with the primary screen plus the
  // Windows loopback audio track, so meetings play straight into the pipeline.
  ses.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer
      .getSources({ types: ['screen'] })
      .then((sources) => {
        const video = sources[0]
        if (!video) {
          callback({})
          return
        }
        callback({ video, audio: 'loopback' })
      })
      .catch(() => callback({}))
  })

  ses.setPermissionRequestHandler((_contents, permission, callback) => {
    const allowed = new Set([
      'media',
      'microphone',
      'audioCapture',
      'display-capture',
      'clipboard-read',
      'clipboard-sanitized-write'
    ])
    callback(allowed.has(permission))
  })

  ses.setPermissionCheckHandler((_contents, permission) => {
    return ['media', 'microphone', 'audioCapture', 'display-capture'].includes(permission)
  })
}

/** Renders a note as portable markdown, matching what the UI shows. */
function noteToMarkdown(noteId: string): string {
  const store = getStore()
  const note = store.getNote(noteId)
  if (!note) return ''
  const segments = store.listSegments(noteId)
  const lines: string[] = [`# ${note.title}`, '']
  const when = note.startedAt ?? note.createdAt
  lines.push(`_${new Date(when).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}_`)
  if (note.attendees.length > 0) {
    lines.push('', `**Attendees:** ${note.attendees.map((a) => a.name).join(', ')}`)
  }
  if (note.tags.length > 0) lines.push('', `**Tags:** ${note.tags.join(', ')}`)
  lines.push('', '---', '', note.summary?.trim() || '_No notes drafted yet._')
  if (segments.length > 0) {
    lines.push('', '---', '', '## Transcript', '')
    let speaker = ''
    for (const segment of segments) {
      if (segment.speaker && segment.speaker !== speaker) {
        speaker = segment.speaker
        lines.push('', `**${speaker}**`)
      }
      lines.push(`- ${segment.text}`)
    }
  }
  lines.push('')
  return lines.join('\n')
}

/**
 * Points local engines at a model that actually exists on disk. A settings file
 * written by an older build (or by a machine with a different model set) must
 * never leave the app pointed at a file that is not there.
 */
function normalizeSettings(settings: AppSettings): AppSettings {
  const engines = structuredClone(settings.engines)
  // Multilingual first: a fresh install should speak English and Spanish before
  // it speaks only English. English-only models stay as the last resort.
  const asrLadder = [
    'ggml-base-q5_1.bin',
    'ggml-tiny-q5_1.bin',
    'ggml-small-q5_1.bin',
    'ggml-base.en-q5_1.bin',
    'ggml-small.en-q5_1.bin',
    'ggml-distil-small.en.bin'
  ]
  // Only local engines point at downloaded files; a hosted model name must never
  // be rewritten into a local weights name (the API answers 404 for that).
  if (engines.asr.engine === 'local-whisper' && /\.(bin|gguf)$/i.test(engines.asr.modelId) && !fs.existsSync(modelPath(engines.asr.modelId))) {
    const fallback = asrLadder.find((id) => fs.existsSync(modelPath(id)))
    if (fallback) engines.asr.modelId = fallback
  }
  // "Spoken language" used to be a free-text box; people typed "English Spanish".
  // The setting is one Whisper language token or `auto`, anything else means auto.
  const SPOKEN = new Set([
    'auto', 'en', 'es', 'en+es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'zh', 'ja', 'ko', 'ar',
    'hi', 'tr', 'vi', 'th', 'id', 'ms', 'sv', 'da', 'no', 'fi', 'cs', 'hu', 'ro', 'el', 'he'
  ])
  const spoken = String(settings.transcriptionLanguage ?? 'auto').trim().toLowerCase()
  const transcriptionLanguage = SPOKEN.has(spoken) ? spoken : 'auto'
  // Auto (and any non-English language) only works on a multilingual model. If an
  // English-only model is selected, move to a multilingual one that exists.
  if (
    engines.asr.engine === 'local-whisper' &&
    transcriptionLanguage !== 'en' &&
    /\.en[.-]/i.test(engines.asr.modelId)
  ) {
    const multi = ['ggml-base-q5_1.bin', 'ggml-tiny-q5_1.bin', 'ggml-small-q5_1.bin'].find((id) => fs.existsSync(modelPath(id)))
    if (multi) engines.asr.modelId = multi
  }
  if (engines.asr.engine !== 'local-whisper' && /\.(bin|gguf)$/i.test(engines.asr.modelId)) {
    engines.asr.modelId = engines.asr.engine === 'groq-whisper' ? 'whisper-large-v3-turbo' : 'whisper-1'
  }
  const llmLadder = ['qwen2.5-3b-instruct-q4_k_m.gguf', 'qwen2.5-1.5b-instruct-q4_k_m.gguf']
  if (engines.llm.engine !== 'local-llama') engines.llm.model = modelForEngine(engines.llm.engine, engines.llm.model)
  if (engines.llm.engine === 'local-llama' && /\.(bin|gguf)$/i.test(engines.llm.model) && !fs.existsSync(modelPath(engines.llm.model))) {
    const fallback = llmLadder.find((id) => fs.existsSync(modelPath(id)))
    if (fallback) engines.llm.model = fallback
  }
  // A hosted engine always talks to its own endpoint. Leaving the field blank made
  // the Settings form show an Ollama-looking placeholder next to "Google Gemini".
  if (!engines.llm.baseUrl?.trim()) {
    engines.llm.baseUrl =
      engines.llm.engine === 'local-llama' || engines.llm.engine === 'ollama'
        ? 'http://127.0.0.1:11434/v1'
        : (REMOTE_PRESETS[engines.llm.engine] ?? REMOTE_PRESETS['openai-compatible']).baseUrl
  }
  // Older profiles predate the caption window and the sixth hotkey.
  const hotkeys = { ...defaultSettings.hotkeys, ...(settings.hotkeys ?? {}) }
  const withDefaults: AppSettings = {
    ...settings,
    captionsAuto: settings.captionsAuto !== false,
    latency: settings.latency === 'quality' || settings.latency === 'balanced' ? settings.latency : 'instant',
    captionsOpacity: clampOpacity(settings.captionsOpacity),
    captionsAlwaysOnTop: settings.captionsAlwaysOnTop !== false,
    transcriptionLanguage,
    hotkeys,
    engines
  }
  return withDefaults
}

function buildStamp(): string {
  try {
    const stamp = new Date(fs.statSync(__filename).mtimeMs)
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())} ${pad(stamp.getHours())}:${pad(stamp.getMinutes())}`
  } catch {
    return 'unknown'
  }
}

function registerIpc(): void {
  ipcMain.handle('app:info', (): AppInfo => {
    return {
      version: app.getVersion(),
      platform: process.platform as AppInfo['platform'],
      arch: process.arch,
      electron: process.versions.electron,
      node: process.versions.node,
      chrome: process.versions.chrome,
      userDataDir: app.getPath('userData'),
      dbPath: dbFile(),
      build: buildStamp()
    }
  })

  ipcMain.on('window:minimize', () => mainWindow?.minimize())
  ipcMain.on('window:toggle-maximize', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  ipcMain.on('window:close', () => mainWindow?.close())
  ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false)

  ipcMain.handle('settings:get', () => {
    const stored = getStore().getSettings(defaultSettings)
    const normalized = normalizeSettings(stored)
    if (JSON.stringify(normalized) !== JSON.stringify(stored)) getStore().saveSettings(normalized)
    return normalized
  })
  ipcMain.handle('settings:save', (_event, settings: AppSettings) => {
    const saved = getStore().saveSettings(settings)
    captionsStyle()
    return saved
  })

  ipcMain.handle('notes:list', (_event, query?: string) => getStore().listNotes(query))
  ipcMain.handle('notes:get', (_event, id: string) => getStore().getNote(id))
  ipcMain.handle('notes:create', (_event, input: Partial<Note>) => getStore().createNote(input))
  ipcMain.handle('notes:update', (_event, id: string, patch: Partial<Note>) => getStore().updateNote(id, patch))
  ipcMain.handle('notes:delete', (_event, id: string) => getStore().deleteNote(id))

  ipcMain.handle('transcript:list', (_event, noteId: string) => getStore().listSegments(noteId))
  ipcMain.handle('transcript:append', (_event, noteId: string, segment: TranscriptSegment) => {
    getStore().appendSegment(noteId, segment)
  })

  ipcMain.handle('models:list', () => listModels())
  ipcMain.handle('models:download', async (_event, id: string) => {
    return downloadModel(id, (progress) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('models:progress', progress)
      }
    })
  })

  ipcMain.handle('notes:markdown', (_event, noteId: string) => noteToMarkdown(noteId))
  ipcMain.handle('notes:export', async (_event, noteId: string) => {
    const note = getStore().getNote(noteId)
    if (!note) return { saved: false as const, reason: 'not-found' as const }
    const markdown = noteToMarkdown(noteId)
    const safeTitle = note.title.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'note'
    const result = await dialog.showSaveDialog({
      title: 'Export note',
      defaultPath: path.join(app.getPath('documents'), `${safeTitle}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (result.canceled || !result.filePath) return { saved: false as const, reason: 'canceled' as const }
    fs.writeFileSync(result.filePath, markdown, 'utf8')
    return { saved: true as const, path: result.filePath }
  })

  ipcMain.handle('captions:toggle', () => toggleCaptions())
  ipcMain.handle('captions:show', () => {
    const shown = showCaptions()
    captionsStyle()
    return shown
  })
  ipcMain.handle('captions:hide', () => {
    hideCaptions()
    return false
  })
  ipcMain.handle('captions:visible', () => captionsVisible())
  ipcMain.handle('captions:resize', (_event, size: { width: number; height: number }) => resizeCaptions(size))
  ipcMain.handle(
    'captions:set-style',
    (_event, patch: { opacity?: number; alwaysOnTop?: boolean }) => {
      const current = getSettings()
      const next = {
        ...current,
        captionsOpacity: patch.opacity ?? current.captionsOpacity,
        captionsAlwaysOnTop: patch.alwaysOnTop ?? current.captionsAlwaysOnTop
      }
      getStore().saveSettings(next)
      return captionsStyle()
    }
  )
  ipcMain.handle('captions:style', () => captionsStyle())
  ipcMain.handle('captions:open-os', () => openLiveCaptions())
  ipcMain.handle('captions:available', () => liveCaptionsAvailable())

  ipcMain.handle('capture:start', async (_event, options: CaptureStartOptions) => {
    const state = await recorder.start(getStore(), getStore().getSettings(defaultSettings), {
      ...options,
      spoolDir: path.join(app.getPath('userData'), 'spool')
    })
    // The caption window is useful the moment recording starts, so open it here
    // instead of making the user hunt for it mid-call.
    const live = getSettings()
    if (live.captionsAuto || (live.live?.enabled && live.live.showOverlayCard)) showCaptions()
    return state
  })
  ipcMain.handle('capture:stop', async () => {
    await recorder.stop()
    getLive().cancel()
    if (getSettings().captionsAuto) hideCaptions()
    return recorder.current
  })
  ipcMain.handle('capture:state', () => recorder.current)

  ipcMain.handle('live:ask', (_event, question?: string) => {
    getLive().ask(question, 'manual')
    return true
  })
  ipcMain.handle('live:cancel', () => {
    getLive().cancel()
    return true
  })
  ipcMain.handle('live:history', (_event, noteId: string | null) =>
    getStore().listLiveAnswers(noteId ?? recorder.current?.noteId ?? null)
  )
  ipcMain.handle('live:clear', (_event, noteId: string | null) => {
    getStore().clearLiveAnswers(noteId ?? recorder.current?.noteId ?? null)
    return true
  })
  ipcMain.handle('live:state', () => getLive().state)
  ipcMain.on('capture:chunk', (_event, source: CaptureSource, samples: Float32Array) => {
    recorder.push(source, samples instanceof Float32Array ? samples : new Float32Array(samples as ArrayBuffer))
  })

  ipcMain.handle('notes:translate', async (_event, noteId: string, lang: TranslateLang) => {
    const ai = getAi()
    sendAi({ type: 'translate-start', noteId, lang })
    try {
      const result = await translateNote(ai, noteId, lang, (done, total) => {
        sendAi({ type: 'translate-progress', noteId, lang, done, total })
      })
      sendAi({ type: 'translate-done', noteId, lang, lines: result.lines })
      return result
    } catch (error) {
      // Always clear the renderer's progress row, even when a batch fails.
      sendAi({ type: 'translate-done', noteId, lang, lines: 0 })
      throw error
    }
  })

  ipcMain.handle('notes:translation', (_event, noteId: string, lang: 'en' | 'es') => ({
    summary: getStore().getNoteTranslation(noteId, lang),
    segments: getStore().listSegmentTranslations(noteId, lang),
    languages: getStore().translationLanguages(noteId)
  }))

  ipcMain.handle('notes:summarize', async (_event, noteId: string) => getAi().summarizeNote(noteId))
  ipcMain.handle('chat:history', (_event, noteId: string) => getStore().listChatMessages(noteId))
  ipcMain.handle('chat:send', async (_event, noteId: string, question: string) => getAi().chat(noteId, question))
  ipcMain.handle('chat:clear', (_event, noteId: string) => getStore().clearChat(noteId))
  ipcMain.handle('recipes:run', async (_event, noteId: string, name: string, template: string) => getAi().runRecipe(noteId, name, template))
}

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    // A second launch means the user wants the window back, even when the first
    // copy only had a hidden widget left.
    if (!mainWindow) {
      createWindow()
      return
    }
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {

    if (await runSelfTest()) return
    initLog(path.join(app.getPath('userData'), 'logs'))
    await startRendererServer()
    initCaptions({
      url: () => rendererUrl(),
      preload: path.join(__dirname, '../preload/index.js'),
      bounds: () => {
        const raw = getStore().getSetting<string>('captions_bounds')
        if (!raw) return { width: 860, height: 300 }
        try {
          const parsed = JSON.parse(raw) as { x?: number; y?: number; width?: number; height?: number }
          return {
            x: parsed.x,
            y: parsed.y,
            width: parsed.width ?? 860,
            height: parsed.height ?? 300
          }
        } catch {
          return { width: 860, height: 300 }
        }
      },
      saveBounds: (bounds) => getStore().setSetting('captions_bounds', JSON.stringify(bounds)),
      isQuitting: () => quitting,
      opacity: () => getSettings().captionsOpacity ?? 0.72,
      alwaysOnTop: () => getSettings().captionsAlwaysOnTop !== false,
      protect: () => getSettings().live?.hideFromCapture !== false
    })
    registerMediaHandlers()
    registerIpc()
    registerShelowIpc()
    const hotkeyReport = applyHotkeys(getSettings().hotkeys)
    for (const item of hotkeyReport) if (!item.ok) console.warn(`[hotkeys] ${item.action} ${item.accelerator}: ${item.error}`)
    createWindow()

    if (process.env.GC_PROBE_CAPTIONS === '1') {
      const outDir = process.env.GC_PROBE_OUT ?? app.getPath('temp')
      await new Promise((resolve) => setTimeout(resolve, 1200))
      showCaptions()
      await new Promise((resolve) => setTimeout(resolve, 1200))
      const widget = captionsWindow()
      if (widget) {
        const now = Date.now()
        widget.webContents.send('capture:state', {
          active: true,
          noteId: 'probe',
          segments: 3,
          partials: 1,
          processing: false,
          levels: { mic: 0.24, system: 0 }
        })
        for (const [i, item] of [
          { speaker: 'Maya Chen', text: 'Okay, let us start. The main thing today is the offline beta.', at: 0 },
          { speaker: 'Diego Alvarez', text: 'The one blocker is the Windows loopback capture — we lose the first 300 ms.', at: 6000 },
          { speaker: 'Sam Patel', text: 'Resume logic is small, maybe a day.', at: 15000 }
        ].entries()) {
          widget.webContents.send('capture:segment', {
            id: `probe-${i}`,
            noteId: 'probe',
            speaker: item.speaker,
            text: item.text,
            startMs: now - 180000 + item.at,
            endMs: now - 180000 + item.at + 4000
          })
        }
        widget.webContents.send('capture:partial', {
          id: 'probe-partial',
          noteId: 'probe',
          speaker: 'You',
          text: 'I think it is a warm-up ordering problem',
          startMs: now - 30000,
          endMs: now - 26000
        })
        await new Promise((resolve) => setTimeout(resolve, 900))
        const image = await widget.webContents.capturePage()
        fs.writeFileSync(path.join(outDir, 'captions.png'), image.toPNG())
        await widget.webContents.executeJavaScript(
          `(() => { const b = document.querySelector('.cc__btn[title="Caption settings"]'); b && b.click(); return true })()`
        )
        await new Promise((resolve) => setTimeout(resolve, 600))
        const panelImage = await widget.webContents.capturePage()
        fs.writeFileSync(path.join(outDir, 'captions-panel.png'), panelImage.toPNG())
        await widget.webContents.executeJavaScript(
          `(() => { const b = document.querySelector('.cc__btn[title="Caption settings"]'); b && b.click(); return true })()`
        )
        const rect = widget.getBounds()
        fs.writeFileSync(
          path.join(outDir, 'captions.json'),
          JSON.stringify({ visible: widget.isVisible(), alwaysOnTop: widget.isAlwaysOnTop(), bounds: rect }, null, 2)
        )
      }
      app.quit()
      return
    }

    if (process.env.GC_AUDIO_DIAG === '1') {
      const win = BrowserWindow.getAllWindows()[0]
      await new Promise((resolve) => setTimeout(resolve, 1500))
      console.log(await runAudioDiag(win))
      app.quit()
      return
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') quitNow('all windows closed')
  })

  app.on('before-quit', () => {
    quitting = true
    try {
      killRunningServers()
    } catch {
      /* nothing to kill */
    }
    destroyCaptions()
    try {
      store?.close()
    } catch {
      /* already closed */
    }
    store = null
    const bail = setTimeout(() => app.exit(0), 1500)
    bail.unref?.()
  })
}
// ---------------------------------------------------------------- Shelow extras ---

function getSettings(): AppSettings {
  return normalizeSettings(getStore().getSettings(defaultSettings))
}

function defaultExportDir(): string {
  return path.join(app.getPath('documents'), 'Shelow Exports')
}

/** Export target: the user's choice, or Documents\Shelow Exports. */
function exportDirNow(): string {
  const dir = getSettings().exportDir?.trim() || defaultExportDir()
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function safeFileName(value: string): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return cleaned || 'Shelow note'
}

function clock(ms: number, style: 'srt' | 'vtt'): string {
  const total = Math.max(0, Math.round(ms))
  const hours = Math.floor(total / 3_600_000)
  const minutes = Math.floor((total % 3_600_000) / 60_000)
  const seconds = Math.floor((total % 60_000) / 1000)
  const millis = total % 1000
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${style === 'srt' ? ',' : '.'}${pad(millis, 3)}`
}

function plainTranscript(noteId: string): string {
  return getStore()
    .listSegments(noteId)
    .map((segment) => `${segment.speaker ?? 'Speaker'}: ${segment.text}`)
    .join('\n')
}

function srtTranscript(noteId: string): string {
  const segments = getStore().listSegments(noteId)
  return segments
    .map((segment, index) => {
      const who = segment.speaker ? `${segment.speaker}: ` : ''
      return `${index + 1}\n${clock(segment.startMs, 'srt')} --> ${clock(segment.endMs, 'srt')}\n${who}${segment.text}\n`
    })
    .join('\n')
}

function vttTranscript(noteId: string): string {
  const segments = getStore().listSegments(noteId)
  const body = segments
    .map((segment) => {
      const who = segment.speaker ? `<v ${segment.speaker}>` : ''
      return `${clock(segment.startMs, 'vtt')} --> ${clock(segment.endMs, 'vtt')}\n${who}${segment.text}\n`
    })
    .join('\n')
  return `WEBVTT\n\n${body}`
}

function exportNoteFile(noteId: string, format: 'md' | 'txt' | 'srt' | 'vtt'): string {
  const note = getStore().getNote(noteId)
  if (!note) throw new Error('Note not found')
  const body =
    format === 'md'
      ? noteToMarkdown(noteId)
      : format === 'srt'
        ? srtTranscript(noteId)
        : format === 'vtt'
          ? vttTranscript(noteId)
          : `${note.title}\n\n${note.summary}\n\n${plainTranscript(noteId)}\n`
  const file = path.join(exportDirNow(), `${safeFileName(note.title)}.${format}`)
  fs.writeFileSync(file, body, 'utf8')
  return file
}

function shortcutPath(kind: 'desktop' | 'startmenu'): string {
  if (kind === 'desktop') return path.join(app.getPath('desktop'), 'Shelow.lnk')
  return path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Shelow.lnk')
}

function writeShortcut(kind: 'desktop' | 'startmenu', args = ''): string {
  const file = shortcutPath(kind)
  const exe = app.getPath('exe')
  const options: Electron.ShortcutDetails = {
    target: exe,
    args,
    cwd: path.dirname(exe),
    description: 'Shelow - live meeting copilot',
    icon: path.join(path.dirname(exe), 'shelow.ico'),
    iconIndex: 0
  }
  const ok = shell.writeShortcutLink(file, 'create', options)
  if (!ok) throw new Error(`Could not write ${file}`)
  return file
}

function listShortcuts(): { kind: 'desktop' | 'startmenu'; path: string; exists: boolean; target: string }[] {
  return (['desktop', 'startmenu'] as const).map((kind) => {
    const file = shortcutPath(kind)
    let target = ''
    try {
      const details = shell.readShortcutLink(file)
      target = details.target ?? ''
    } catch {
      target = ''
    }
    return { kind, path: file, exists: fs.existsSync(file), target }
  })
}

function sendToWindow(channel: string, payload?: unknown): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send(channel, payload)
}

/** Register the user's global hotkeys; returns per-action failures instead of throwing. */
function applyHotkeys(hotkeys: Record<string, string>): { action: string; accelerator: string; ok: boolean; error?: string }[] {
  globalShortcut.unregisterAll()
  const results: { action: string; accelerator: string; ok: boolean; error?: string }[] = []
  for (const [action, accelerator] of Object.entries(hotkeys ?? {})) {
    if (!accelerator) continue
    try {
      const ok = globalShortcut.register(accelerator, () => {
        if (action === 'recordToggle') {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show()
        }
        if (action === 'captionsToggle') {
          toggleCaptions()
          return
        }
        if (action === 'answerNow') {
          // Instant answer: no window switch, the answer card appears in the overlay.
          showCaptions()
          getLive().ask(undefined, 'manual')
          return
        }
        sendToWindow('hotkey', action)
      })
      results.push({ action, accelerator, ok, error: ok ? undefined : 'already taken by another app' })
    } catch (error) {
      results.push({ action, accelerator, ok: false, error: String(error) })
    }
  }
  return results
}

async function testEngine(kind: 'asr' | 'llm' | 'live'): Promise<{ ok: boolean; message: string; ms: number; model?: string }> {
  const settings = getSettings()
  const started = Date.now()
  try {
    if (kind === 'llm' || kind === 'live') {
      const live = kind === 'live'
      const result = await getAi().testEngine(live ? 'live' : 'llm')
      return {
        ok: true,
        message: result,
        ms: Date.now() - started,
        model: live ? (settings.engines.liveLlm ?? settings.engines.llm).model : settings.engines.llm.model
      }
    }
    if (settings.engines.asr.engine === 'local-whisper') {
      const binary = whisperBinary()
      const model = settings.engines.asr.customModelPath?.trim() || modelPath(settings.engines.asr.modelId)
      if (!fs.existsSync(binary)) throw new Error('whisper.cpp binary is missing from resources\runtimes')
      if (!fs.existsSync(model)) throw new Error('whisper model file is missing')
      return { ok: true, message: `${path.basename(binary)} ready`, ms: Date.now() - started, model: path.basename(model) }
    }
    const remote = settings.engines.asr.engine === 'groq-whisper'
    const base = remote ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1'
    if (!settings.engines.asr.apiKey?.trim()) throw new Error('Add an API key first')
    const response = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${settings.engines.asr.apiKey.trim()}` } })
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
    return { ok: true, message: 'Key accepted', ms: Date.now() - started, model: settings.engines.asr.modelId }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error), ms: Date.now() - started }
  }
}

function registerShelowIpc(): void {
  ipcMain.handle('app:quit', () => quitNow('asked from settings'))
  ipcMain.handle('app:force-quit', () => {
    // Last resort for a half-dead copy: end every Shelow process, this one included.
    const exe = path.basename(process.execPath)
    console.log(`[quit] force closing every ${exe} process`)
    try {
      spawn('taskkill', ['/IM', exe, '/F', '/T'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    } catch (error) {
      console.error('[quit] taskkill failed', error)
    }
    setTimeout(() => app.exit(0), 400)
  })
  ipcMain.handle('pads:list', () => getStore().listPads())
  ipcMain.handle('pads:get', (_event, id: string) => getStore().getPad(id))
  ipcMain.handle('pads:create', (_event, input: { title?: string; body?: string }) => getStore().createPad(input ?? {}))
  ipcMain.handle('pads:update', (_event, id: string, patch: { title?: string; body?: string }) =>
    getStore().updatePad(id, patch ?? {})
  )
  ipcMain.handle('pads:delete', (_event, id: string) => getStore().deletePad(id))
  ipcMain.handle('notes:search', (_event, query: string) => getStore().searchNotes(query))
  ipcMain.handle('transcript:update', (_event, id: string, patch: { text?: string; speaker?: string }) => {
    getStore().updateSegment(id, patch)
  })
  ipcMain.handle('transcript:rename-speaker', (_event, noteId: string, from: string, to: string) =>
    getStore().renameSpeaker(noteId, from, to)
  )
  ipcMain.handle('transcript:delete', (_event, id: string) => getStore().deleteSegment(id))

  ipcMain.handle('export:dir', () => exportDirNow())
  ipcMain.handle('export:pick-dir', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    if (result.canceled || result.filePaths.length === 0) return null
    const settings = getSettings()
    settings.exportDir = result.filePaths[0]
    getStore().saveSettings(settings)
    return settings.exportDir
  })
  ipcMain.handle('export:open-dir', async () => shell.openPath(exportDirNow()))
  ipcMain.handle('export:write', (_event, noteId: string, format: 'md' | 'txt' | 'srt' | 'vtt') => exportNoteFile(noteId, format))

  ipcMain.handle('models:pick', async (_event, kind: 'asr' | 'llm') => {
    const result = await dialog.showOpenDialog({
      title: kind === 'asr' ? 'Choose a Whisper model' : 'Choose a GGUF model',
      properties: ['openFile'],
      filters:
        kind === 'asr'
          ? [{ name: 'Whisper ggml', extensions: ['bin'] }]
          : [{ name: 'GGUF model', extensions: ['gguf'] }, { name: 'All files', extensions: ['*'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })
  ipcMain.handle('engines:test', (_event, kind: 'asr' | 'llm' | 'live') => testEngine(kind))
  ipcMain.handle('hotkeys:apply', (_event, hotkeys: Record<string, string>) => applyHotkeys(hotkeys))
  ipcMain.handle('shortcuts:list', () => listShortcuts())
  ipcMain.handle('shortcuts:create', (_event, kind: 'desktop' | 'startmenu', args = '') => writeShortcut(kind, args))
  ipcMain.handle('shortcuts:remove', (_event, kind: 'desktop' | 'startmenu') => {
    const file = shortcutPath(kind)
    if (fs.existsSync(file)) fs.rmSync(file, { force: true })
    return true
  })
  ipcMain.handle('shortcuts:reveal', (_event, kind: 'desktop' | 'startmenu') => shell.showItemInFolder(shortcutPath(kind)))

  ipcMain.handle('audio:pick', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Import audio or video',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Audio / video', extensions: ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'webm', 'mp4', 'mov', 'mkv'] }
      ]
    })
    if (result.canceled) return []
    return result.filePaths
  })
  ipcMain.handle('audio:read', (_event, file: string) => {
    const data = fs.readFileSync(file)
    return { name: path.basename(file), bytes: new Uint8Array(data) }
  })
}

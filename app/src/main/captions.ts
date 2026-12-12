import { BrowserWindow } from 'electron'

/**
 * The floating caption window.
 *
 * It is a second renderer window that paints the last transcript lines and the
 * live answer on a transparent background, so it can sit on top of a call while
 * Shelow keeps listening in the background. It receives the same
 * `capture:segment`, `capture:partial` and `ai:event` (live-*) broadcasts as the
 * main window.
 */

export interface CaptionsBounds {
  x?: number
  y?: number
  width: number
  height: number
}

export interface CaptionsOptions {
  /** URL of the renderer bundle with `?captions=1` appended. */
  url: () => string | null
  preload: string
  bounds: () => CaptionsBounds
  saveBounds: (bounds: Required<CaptionsBounds>) => void
  isQuitting: () => boolean
  opacity: () => number
  alwaysOnTop: () => boolean
  /** When true the window is hidden from screen shares and recordings. */
  protect: () => boolean
}

let window: BrowserWindow | null = null
let options: CaptionsOptions | null = null
let saveTimer: NodeJS.Timeout | null = null

const DEFAULT_BOUNDS: CaptionsBounds = { width: 860, height: 300 }

export function initCaptions(next: CaptionsOptions): void {
  options = next
}

export function captionsWindow(): BrowserWindow | null {
  return window && !window.isDestroyed() ? window : null
}

export function captionsVisible(): boolean {
  const current = captionsWindow()
  return Boolean(current && current.isVisible())
}

export function showCaptions(): boolean {
  if (!options) return false
  const url = options.url()
  if (!url) return false

  const existing = captionsWindow()
  if (existing) {
    if (existing.isMinimized()) existing.restore()
    existing.showInactive()
    existing.setAlwaysOnTop(options.alwaysOnTop(), options.alwaysOnTop() ? 'screen-saver' : 'normal')
    return true
  }

  const bounds = { ...DEFAULT_BOUNDS, ...options.bounds() }
  window = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: Math.max(320, bounds.width),
    height: Math.max(120, bounds.height),
    minWidth: 320,
    minHeight: 120,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    title: 'Shelow captions',
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })

  window.setAlwaysOnTop(true, 'screen-saver')
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  // Windows 10 2004+ / macOS: the window is left out of screen captures, so a
  // shared screen does not reveal the copilot. Screen readers and photos of the
  // screen are outside this guarantee.
  window.setContentProtection(options.protect())
  window.loadURL(`${url}?captions=1`)
  window.once('ready-to-show', () => window?.showInactive())

  const persist = () => {
    if (!window || window.isDestroyed() || !options) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (!window || window.isDestroyed() || !options) return
      const rect = window.getBounds()
      options.saveBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
    }, 400)
  }
  window.on('moved', persist)
  window.on('resized', persist)
  window.on('closed', () => {
    window = null
  })
  // Closing the widget hides it; only quitting the app destroys it.
  window.on('close', (event) => {
    if (options && options.isQuitting()) return
    event.preventDefault()
    window?.hide()
  })
  return true
}

export function hideCaptions(): void {
  const current = captionsWindow()
  if (current) current.hide()
}

export function toggleCaptions(): boolean {
  if (captionsVisible()) {
    hideCaptions()
    return false
  }
  return showCaptions()
}

export function destroyCaptions(): void {
  const current = window
  window = null
  if (current && !current.isDestroyed()) current.destroy()
}

/** Push the user's appearance choice into the caption renderer. */
export function captionsStyle(): { opacity: number; alwaysOnTop: boolean } {
  const opacity = Math.min(1, Math.max(0.25, options?.opacity() ?? 0.72))
  const alwaysOnTop = options?.alwaysOnTop() ?? true
  const current = captionsWindow()
  if (current) {
    current.setAlwaysOnTop(alwaysOnTop, alwaysOnTop ? 'screen-saver' : 'normal')
    current.setContentProtection(options?.protect() ?? true)
    current.webContents.send('captions:style', { opacity, alwaysOnTop })
  }
  return { opacity, alwaysOnTop }
}

/** Resize the widget to a preset while keeping it on screen. */
export function resizeCaptions(size: { width: number; height: number }): boolean {
  const current = captionsWindow()
  if (!current) return false
  const bounds = current.getBounds()
  const width = Math.max(320, Math.round(size.width))
  const height = Math.max(120, Math.round(size.height))
  current.setBounds({ x: bounds.x, y: bounds.y, width, height })
  return true
}
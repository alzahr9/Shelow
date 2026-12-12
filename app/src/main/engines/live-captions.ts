/**
 * Windows "Live captions" as a transcription source.
 *
 * Windows 11 22H2+ ships an on-device dictation pipeline for system audio. Its
 * window exposes the recognised line through UI Automation, so we can read
 * captions with no audio capture, no model download and no network — the text
 * the OS already produced, at the speed it produced it.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const LIVE_CAPTIONS_EXE = 'C:\\Windows\\System32\\LiveCaptions.exe'

export interface LiveCaptionEvent {
  /** The current (possibly still growing) caption line. */
  text: string
  /** True while the OS is still refining this line. */
  provisional: boolean
}

export function liveCaptionsAvailable(): boolean {
  try {
    return fs.existsSync(LIVE_CAPTIONS_EXE)
  } catch {
    return false
  }
}

/** Starts the OS captions app; harmless when it is already open. */
export function openLiveCaptions(): boolean {
  if (!liveCaptionsAvailable()) return false
  try {
    const child = spawn(LIVE_CAPTIONS_EXE, [], { detached: true, stdio: 'ignore', windowsHide: false })
    child.unref()
    return true
  } catch {
    return false
  }
}

function watcherScript(): string {
  // Emitted next to the compiled main bundle by scripts/build.mjs and shipped
  // inside the packaged app, so this path works in dev and in the build.
  return path.join(__dirname, '..', 'live-captions-watch.ps1')
}

export class LiveCaptionsSource {
  private child: ChildProcess | null = null
  private buffer = ''
  private stopped = false
  private startedAt = 0
  private lastLine = ''
  private lastChangeAt = 0
  private index = 0
  private commitTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly onText: (event: LiveCaptionEvent) => void,
    private readonly onStatus: (status: 'ready' | 'missing' | 'error', detail?: string) => void,
    private readonly idleCommitMs = 900
  ) {}

  get running(): boolean {
    return this.child !== null
  }

  start(): void {
    if (this.child) return
    this.stopped = false
    this.startedAt = Date.now()
    this.index = 0
    this.lastLine = ''

    const script = watcherScript()
    if (!fs.existsSync(script)) {
      this.onStatus('error', `watcher script missing: ${script}`)
      return
    }

    const child = spawn(
      'pwsh.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    )

    this.child = child
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.consume(chunk))
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const text = chunk.trim()
      if (text) this.onStatus('error', text)
    })
    child.on('exit', () => {
      this.child = null
      if (!this.stopped) this.onStatus('missing', 'the caption watcher stopped')
    })
    child.on('error', (error) => {
      this.child = null
      this.onStatus('error', error.message)
    })
  }

  stop(): void {
    this.stopped = true
    if (this.commitTimer) {
      clearTimeout(this.commitTimer)
      this.commitTimer = null
    }
    if (this.child) {
      try {
        this.child.kill()
      } catch {
        /* already gone */
      }
      this.child = null
    }
  }

  /** Emits the pending line so nothing is lost when a recording stops. */
  flush(): void {
    if (this.lastLine.trim()) this.emitFinal(this.lastLine.trim())
    this.lastLine = ''
  }

  private consume(chunk: string): void {
    this.buffer += chunk
    let newline = this.buffer.indexOf('\n')
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) this.handle(line)
      newline = this.buffer.indexOf('\n')
    }
  }

  private handle(line: string): void {
    let parsed: { event?: string; text?: string }
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    if (parsed.event === 'ready') {
      this.onStatus('ready')
      return
    }
    if (parsed.event === 'missing') {
      this.onStatus('missing')
      return
    }
    if (parsed.event !== 'text') return

    const text = (parsed.text ?? '').trim()
    if (!text) return

    const previous = this.lastLine
    // The OS rewrites a line as it recognises more words; a line that does not
    // extend the previous one means the speaker moved on, so commit the old one.
    const sameLine = previous !== '' && (text.startsWith(previous) || previous.startsWith(text))
    if (!sameLine && previous) this.emitFinal(previous)

    this.lastLine = text
    this.lastChangeAt = Date.now()
    this.onText({ text, provisional: true })
    this.scheduleCommit()
  }

  private scheduleCommit(): void {
    if (this.commitTimer) clearTimeout(this.commitTimer)
    this.commitTimer = setTimeout(() => {
      this.commitTimer = null
      const idleFor = Date.now() - this.lastChangeAt
      if (idleFor < this.idleCommitMs) {
        this.scheduleCommit()
        return
      }
      if (this.lastLine.trim()) {
        this.emitFinal(this.lastLine.trim())
        this.lastLine = ''
      }
    }, this.idleCommitMs)
  }

  private emitFinal(text: string): void {
    this.index += 1
    this.onText({ text, provisional: false })
  }
}

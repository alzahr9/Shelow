import fs from 'node:fs'
import path from 'node:path'

/**
 * Plain-text app log for the things that used to vanish with the console:
 * provider status codes, retry waits, VAD segments and queue depth. Kept
 * deliberately tiny — one file, rotated at 2 MB, failures are swallowed so
 * logging can never take the app down.
 */
const MAX_BYTES = 2 * 1024 * 1024
let logPath = ''
let stream: fs.WriteStream | null = null
let written = 0

export function initLog(dir: string): void {
  try {
    fs.mkdirSync(dir, { recursive: true })
    logPath = path.join(dir, 'shelow.log')
    try {
      written = fs.statSync(logPath).size
    } catch {
      written = 0
    }
    if (written > MAX_BYTES) {
      try {
        fs.renameSync(logPath, path.join(dir, 'shelow.old.log'))
      } catch {
        /* the old log may be locked */
      }
      written = 0
    }
    stream = fs.createWriteStream(logPath, { flags: 'a' })
    stream.on('error', () => {
      stream = null
    })
  } catch {
    stream = null
  }
}

export function logLine(scope: string, ...parts: unknown[]): void {
  const text = parts
    .map((part) => (typeof part === 'string' ? part : part instanceof Error ? part.message : JSON.stringify(part)))
    .join(' ')
  const line = `${new Date().toISOString()} [${scope}] ${text}\n`
  try {
    if (stream) {
      stream.write(line)
      written += line.length
      if (written > MAX_BYTES && logPath) {
        stream.end()
        stream = null
        initLog(path.dirname(logPath))
      }
    } else {
      process.stderr.write(line)
    }
  } catch {
    /* logging must never break recording */
  }
}

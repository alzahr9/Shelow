import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { app } from 'electron'

/**
 * Locates the bundled offline runtimes.
 *
 * Dev: `_tools/dl` at the repository root (downloaded by `_tools/dl-models.mjs`).
 * Packaged: `resources/runtimes` next to the app.
 * Both can be overridden with GC_RUNTIME_DIR / GC_MODELS_DIR.
 */
export function runtimesRoot(): string {
  if (process.env.GC_RUNTIME_DIR) return process.env.GC_RUNTIME_DIR
  if (app.isPackaged) return path.join(process.resourcesPath, 'runtimes')
  return path.resolve(__dirname, '../../../../_tools/dl')
}

export function modelsDir(): string {
  if (process.env.GC_MODELS_DIR) return process.env.GC_MODELS_DIR
  return runtimesRoot()
}

export function whisperBinary(): string {
  const root = runtimesRoot()
  const candidates = [
    path.join(root, 'whisper-runtime/Release/whisper-server.exe'),
    path.join(root, 'whisper-runtime/whisper-server.exe'),
    path.join(root, 'whisper/whisper-server.exe')
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]
}

export function llamaBinary(): string {
  const root = runtimesRoot()
  const candidates = [
    path.join(root, 'llama-runtime/llama-server.exe'),
    path.join(root, 'llama/llama-server.exe')
  ]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]
}

export function modelFile(name: string): string {
  return path.join(modelsDir(), name)
}

/**
 * Accepts either an absolute path, a bare file name inside the models folder, or
 * an empty value that falls back to `fallback`.
 */
export function resolveModelPath(candidate: string | undefined, fallback: string): string {
  const name = candidate?.trim() || fallback
  if (path.isAbsolute(name)) return name
  return modelFile(name)
}

export function cpuThreads(): number {
  const cores = os.cpus().length || 4
  return Math.max(2, Math.min(6, Math.floor(cores / 2)))
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => (port ? resolve(port) : reject(new Error('could not allocate a port'))))
    })
  })
}

export interface ManagedProcess {
  readonly port: number
  readonly child: ChildProcess
  stop(): Promise<void>
}

/**
 * Every server this process spawned. On Windows a child does not die with its
 * parent, so a plain quit leaves whisper-server and llama-server holding memory
 * (and their model files) until someone kills them by hand.
 */
const running = new Set<ChildProcess>()

/** Kills every local server started by this process. Safe to call twice. */
export function killRunningServers(): void {
  for (const child of running) {
    try {
      child.kill('SIGKILL')
    } catch {
      /* already gone */
    }
  }
  running.clear()
}

/**
 * Spawns a local server binary with output captured in a log file.
 * stdio is 'ignore' because piped stdio is not always available on Windows
 * hosts with restrictive process sandboxes.
 */
export function spawnServer(options: {
  binary: string
  args: string[]
  logFile: string
  cwd?: string
}): ManagedProcess {
  fs.mkdirSync(path.dirname(options.logFile), { recursive: true })
  const log = fs.openSync(options.logFile, 'a')
  const child = spawn(options.binary, options.args, {
    cwd: options.cwd ?? path.dirname(options.binary),
    stdio: ['ignore', log, log],
    windowsHide: true
  })
  running.add(child)
  child.once('exit', () => running.delete(child))
  child.once('error', () => running.delete(child))

  const argv = options.args.join(' ')
  fs.writeSync(log, `\n--- spawn ${options.binary} ${argv} ---\n`)

  return {
    port: 0,
    child,
    async stop() {
      if (child.exitCode !== null) {
        fs.closeSync(log)
        return
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL')
          } catch {
            /* already gone */
          }
          resolve()
        }, 4000)
        child.once('exit', () => {
          clearTimeout(timer)
          resolve()
        })
        try {
          child.kill()
        } catch {
          clearTimeout(timer)
          resolve()
        }
      })
      try {
        fs.closeSync(log)
      } catch {
        /* ignore */
      }
    }
  }
}

/** Polls a URL until it answers 2xx/4xx (server is listening) or the deadline passes. */
export async function waitForServer(url: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError = 'timeout'
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) })
      if (response.status < 500) return
      lastError = `status ${response.status}`
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await delay(250)
  }
  throw new Error(`server at ${url} did not become ready: ${lastError}`)
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}



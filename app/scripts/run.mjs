/**
 * Launches the built app.
 *
 * Child processes are spawned with inherited stdio on purpose: the host
 * sandbox only permits child processes that do not use pipes.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import url from 'node:url'

const here = path.dirname(url.fileURLToPath(import.meta.url))
const appRoot = path.resolve(here, '..')
const electronExe = path.join(appRoot, 'node_modules', 'electron', 'dist', 'electron.exe')

if (!fs.existsSync(electronExe)) {
  console.error(`[run] electron not found at ${electronExe}`)
  process.exit(1)
}
if (!fs.existsSync(path.join(appRoot, 'out', 'main', 'index.js'))) {
  console.error('[run] build output missing — run `node scripts/build.mjs` first')
  process.exit(1)
}

const env = { ...process.env, ELECTRON_ENABLE_LOGGING: '1' }
// The host shell exports ELECTRON_RUN_AS_NODE=1 (it is used for Node-side
// probes); Electron would then run as plain Node and never create a window.
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electronExe, [appRoot], {
  cwd: appRoot,
  stdio: 'inherit',
  env
})

child.on('exit', (code) => process.exit(code ?? 0))

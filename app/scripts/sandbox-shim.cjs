/**
 * Sandbox shim.
 *
 * This machine runs the build under a file/process sandbox that forbids
 * child processes whose stdio is a pipe (spawn fails with EPERM). Vite probes
 * `net use` through child_process.exec at startup purely to detect Windows
 * mapped network drives; a synchronous EPERM there aborts the build.
 *
 * We let that one probe fail asynchronously instead, which makes Vite keep its
 * default (correct) realpath implementation. Every other spawn behaviour is
 * untouched: non-EPERM failures are rethrown.
 *
 * Load with: node -r ./scripts/sandbox-shim.cjs ...
 */
const cp = require('node:child_process')

const originalExec = cp.exec.bind(cp)

cp.exec = function exec(command, options, callback) {
  const cb = typeof options === 'function' ? options : callback
  try {
    return originalExec(command, options, callback)
  } catch (error) {
    if (error && error.code === 'EPERM') {
      if (typeof cb === 'function') process.nextTick(cb, error, '', '')
      return { on() { return this }, kill() {}, pid: -1, stdin: null, stdout: null, stderr: null }
    }
    throw error
  }
}

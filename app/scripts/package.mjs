import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Assembles a portable Windows build without any external packager:
 *   dist/Shelow-win32-x64/
 *     Shelow.exe            (renamed electron binary)
 *     resources/app/             compiled main, preload and renderer
 *     resources/app/node_modules native SQLite driver
 *     resources/runtimes/        whisper.cpp, llama.cpp and the bundled models
 *
 * Everything runs from this folder, so the result is copyable and fully offline.
 */
const here = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(here, '..')
const projectDir = path.resolve(appDir, '..')

const productName = 'Shelow'
// Deliverables live outside the repo so they are easy to find and hand off.
const deliverDir = process.env.GC_DELIVER_DIR ?? path.join(projectDir, 'dist')
// --slim leaves the big language brain out of the download. The app fetches it
// later from Settings -> Local models, or runs on a cloud key.
const slim = process.argv.includes('--slim') || process.env.GC_SLIM === '1'
const folderName = slim ? 'Shelow-slim' : productName
const outDir = path.join(deliverDir, folderName)

const electronDir = path.join(appDir, 'node_modules', 'electron', 'dist')
const runtimesSource = path.join(projectDir, '_tools', 'dl')

function log(message) {
  process.stdout.write(`[package] ${message}\n`)
}

function copyTree(from, to, { filter, skip = [] } = {}) {
  const stat = fs.statSync(from)
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true })
    for (const entry of fs.readdirSync(from)) {
      if (skip.includes(entry)) continue
      copyTree(path.join(from, entry), path.join(to, entry), { filter, skip })
    }
    return
  }
  if (filter && !filter(from)) return
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}

function dirSize(dir) {
  let total = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += dirSize(full)
    else total += fs.statSync(full).size
  }
  return total
}

function requirePath(file) {
  if (!fs.existsSync(file)) throw new Error(`missing: ${file}`)
  return file
}

// ------------------------------------------------------------------ clean ---
// The portable build keeps its database, keys and notes in <outDir>\data. A
// rebuild must not throw the user's history away, so park it and put it back.
const dataDir = path.join(outDir, 'data')
const parkedData = path.join(deliverDir, `.${folderName}-data-parked`)
if (fs.existsSync(parkedData)) {
  // Left over from an interrupted run: that copy is the newest user data.
  log('found data parked by an earlier run')
} else if (fs.existsSync(dataDir)) {
  log('keeping existing data folder')
  fs.renameSync(dataDir, parkedData)
}
// Models downloaded in Settings → Local models land next to the bundled ones in
// resources/runtimes. They are not in _tools/dl, so the clean step below would
// delete them. Park them and put them back after the bundled set is copied.
const runtimesTargetPreview = path.join(outDir, 'resources', 'runtimes')
const parkedModels = path.join(deliverDir, `.${folderName}-models`)
if (fs.existsSync(runtimesTargetPreview)) {
  fs.mkdirSync(parkedModels, { recursive: true })
  let parked = 0
  for (const entry of fs.readdirSync(runtimesTargetPreview, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(bin|gguf)$/i.test(entry.name)) continue
    fs.copyFileSync(path.join(runtimesTargetPreview, entry.name), path.join(parkedModels, entry.name))
    parked += 1
  }
  if (parked) log(`parking ${parked} downloaded model file(s)`)
}
if (fs.existsSync(outDir)) {
  log(`cleaning previous ${outDir}`)
  // Never touch `data`: it is the user's database, keys and notes.
  for (const entry of fs.readdirSync(outDir)) {
    if (entry === 'data') continue
    fs.rmSync(path.join(outDir, entry), { recursive: true, force: true })
  }
}

fs.mkdirSync(outDir, { recursive: true })
  // Portable mode: the app keeps its database, logs and downloads in this folder.
  fs.mkdirSync(path.join(outDir, 'data'), { recursive: true })
// ------------------------------------------------------------ electron core ---
log('copying electron runtime')
requirePath(electronDir)
copyTree(electronDir, outDir, { skip: ['resources'] })

const exeFrom = path.join(outDir, 'electron.exe')
const exeTo = path.join(outDir, `${productName}.exe`)
if (fs.existsSync(exeFrom)) fs.renameSync(exeFrom, exeTo)

// A slim download does not need 44 MB of Chromium translations; keep English
// and Spanish, Chromium falls back to en-US for anything else.
if (slim) {
  const localesDir = path.join(outDir, 'locales')
  if (fs.existsSync(localesDir)) {
    const keep = new Set(['en-US.pak', 'es.pak', 'es-419.pak'])
    let removed = 0
    for (const entry of fs.readdirSync(localesDir)) {
      if (keep.has(entry)) continue
      fs.rmSync(path.join(localesDir, entry), { force: true })
      removed += 1
    }
    log(`trimmed ${removed} locale packs`)
  }
}

// Keep Electron's own default_app out of the way: resources/app wins.
const defaultApp = path.join(outDir, 'resources', 'default_app.asar')
if (fs.existsSync(defaultApp)) fs.rmSync(defaultApp)

// --------------------------------------------------------------- app bundle ---
log('copying compiled app')
const appTarget = path.join(outDir, 'resources', 'app')
fs.mkdirSync(appTarget, { recursive: true })

const manifest = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'))
const packaged = {
  name: 'shelow',
  productName,
  version: manifest.version ?? '1.0.0',
  description: 'Live meeting copilot',
  main: 'out/main/index.js',
  author: 'Alzahr',
  dependencies: { 'better-sqlite3': manifest.dependencies['better-sqlite3'] }
}
fs.writeFileSync(path.join(appTarget, 'package.json'), `${JSON.stringify(packaged, null, 2)}\n`)

copyTree(path.join(appDir, 'out'), path.join(appTarget, 'out'))

// Native driver plus the tiny helper packages it requires at runtime.
for (const dependency of ['better-sqlite3', 'bindings', 'file-uri-to-path']) {
  const source = path.join(appDir, 'node_modules', dependency)
  if (!fs.existsSync(source)) {
    log(`warning: ${dependency} missing, app will fail to open its database`)
    continue
  }
  copyTree(source, path.join(appTarget, 'node_modules', dependency), { skip: ['deps', 'build', 'obj'] })
}
// better-sqlite3 needs precisely the built binding and its JS entry points.
const sqliteRoot = path.join(appDir, 'node_modules', 'better-sqlite3')
const binding = path.join(sqliteRoot, 'build', 'Release', 'better_sqlite3.node')
if (fs.existsSync(binding)) {
  const target = path.join(appTarget, 'node_modules', 'better-sqlite3', 'build', 'Release')
  fs.mkdirSync(target, { recursive: true })
  fs.copyFileSync(binding, path.join(target, 'better_sqlite3.node'))
} else {
  log('warning: better_sqlite3.node not built; run the prebuild step first')
}

// ---------------------------------------------------------------- runtimes ---
log('copying offline runtimes and models')
const runtimesTarget = path.join(outDir, 'resources', 'runtimes')
fs.mkdirSync(runtimesTarget, { recursive: true })

const binaries = ['whisper-runtime', 'llama-runtime']
for (const binary of binaries) {
  const source = path.join(runtimesSource, binary)
  if (!fs.existsSync(source)) {
    log(`warning: ${binary} not present in _tools/dl`)
    continue
  }
  copyTree(source, path.join(runtimesTarget, binary))
}

const models = slim
  ? ['ggml-tiny-q5_1.bin', 'ggml-base-q5_1.bin', 'ggml-tiny.en-q5_1.bin', 'ggml-base.en-q5_1.bin']
  : [
      'ggml-tiny-q5_1.bin',
      'ggml-base-q5_1.bin',
      'ggml-tiny.en-q5_1.bin',
      'ggml-base.en-q5_1.bin',
      'ggml-small.en-q5_1.bin',
      'ggml-distil-small.en.bin',
      'qwen2.5-3b-instruct-q4_k_m.gguf'
    ]
if (slim) log('slim build: no language model bundled — whisper multilingual tiny + base and English tiny + base are included')
let modelsCopied = 0
for (const model of models) {
  const source = path.join(runtimesSource, model)
  if (!fs.existsSync(source)) {
    log(`skipping model ${model} (not downloaded)`)
    continue
  }
  fs.copyFileSync(source, path.join(runtimesTarget, model))
  modelsCopied += 1
}
if (modelsCopied === 0) log('warning: no models bundled — the app will ask to download them')

// Put back the models the user downloaded from Settings → Local models.
if (fs.existsSync(parkedModels)) {
  let restored = 0
  for (const entry of fs.readdirSync(parkedModels)) {
    const target = path.join(runtimesTarget, entry)
    if (!fs.existsSync(target)) {
      fs.copyFileSync(path.join(parkedModels, entry), target)
      restored += 1
    }
  }
  fs.rmSync(parkedModels, { recursive: true, force: true })
  if (restored) log(`restored ${restored} downloaded model file(s)`)
}

// --------------------------------------------------------------------- icon ---
const iconSource = path.join(projectDir, 'shelow.ico')
const version = manifest.version ?? '1.0.0'
if (fs.existsSync(iconSource)) {
  fs.copyFileSync(iconSource, path.join(outDir, 'shelow.ico'))
  // The pinned taskbar + desktop shortcuts point at this second name (they were
  // retargeted to it once to break a stale Windows icon-cache entry). Write it
  // on every package so the shortcuts never end up with a missing icon file.
  fs.copyFileSync(iconSource, path.join(outDir, 'shelow-wolf.ico'))
} else {
  log('warning: shelow.ico missing — shortcuts will use the default Electron icon')
}

// ------------------------------------------------------------- exe identity ---
// Without this the binary keeps Electron's icon, and Explorer, the taskbar and
// Alt-Tab all fall back to the default logo instead of the wolf.
const rcedit = path.join(appDir, 'node_modules', 'electron-winstaller', 'vendor', 'rcedit.exe')
if (fs.existsSync(iconSource) && fs.existsSync(rcedit)) {
  // rcedit replaces the file it edits; some volumes (this D: drive included)
  // refuse that rename, so stamp a copy on the system drive and move it back.
  const stampDir = fs.mkdtempSync(path.join(appDir, '.stamp-'))
  const stamped = path.join(stampDir, `${productName}.exe`)
  try {
    const { spawnSync } = await import('node:child_process')
    fs.copyFileSync(exeTo, stamped)
    const run = spawnSync(
      rcedit,
      [
        stamped,
        '--set-icon', iconSource,
        '--set-version-string', 'ProductName', productName,
        '--set-version-string', 'FileDescription', 'Shelow - live meeting copilot',
        '--set-version-string', 'CompanyName', 'Alzahr',
        '--set-version-string', 'LegalCopyright', 'Copyright Alzahr',
        '--set-version-string', 'OriginalFilename', `${productName}.exe`,
        '--set-version-string', 'InternalName', productName,
        '--set-file-version', version,
        '--set-product-version', version
      ],
      { stdio: 'ignore' }
    )
    if (run.status === 0) {
      fs.copyFileSync(stamped, exeTo)
      log(`stamped ${productName}.exe with shelow.ico and version ${version}`)
    } else {
      log(`warning: rcedit exited with ${run.status ?? run.signal}`)
    }
  } catch (error) {
    log(`warning: could not stamp the executable (${error.message})`)
  } finally {
    fs.rmSync(stampDir, { recursive: true, force: true })
  }
} else {
  log('warning: rcedit not found — the executable keeps the Electron icon')
}

// --------------------------------------------------------------------- docs ---
const readmeSource = path.join(projectDir, 'README.md')
if (fs.existsSync(readmeSource)) {
  fs.copyFileSync(readmeSource, path.join(outDir, 'README.md'))
} else {
  log('warning: README.md missing')
}

// --------------------------------------------------------------------- data ---
if (fs.existsSync(parkedData)) {
  fs.rmSync(dataDir, { recursive: true, force: true })
  fs.renameSync(parkedData, dataDir)
  log('restored the previous data folder')
}

// ------------------------------------------------------------------- report ---
const bytes = dirSize(outDir)
log(`done → ${outDir}`)
log(`size: ${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`)
log(`launch: "${exeTo}"`)








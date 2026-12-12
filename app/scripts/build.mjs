/**
 * In-process build.
 *
 * Compiles the Electron main/preload targets to CommonJS and the renderer to
 * native ES modules, copies the HTML shell and the ESM vendor files the page
 * imports through its import map. Everything runs inside this Node process on
 * purpose: the host sandbox forbids child processes that use piped stdio, so a
 * normal bundler (esbuild/vite) cannot start here.
 *
 *   node scripts/build.mjs            build
 *   node scripts/build.mjs --check    type-check only
 */
import fs from 'node:fs'
import path from 'node:path'
import url from 'node:url'
import ts from 'typescript'

const here = path.dirname(url.fileURLToPath(import.meta.url))
const appRoot = path.resolve(here, '..')
const outRoot = path.join(appRoot, 'out')

const checkOnly = process.argv.includes('--check')

// The compiler API wants resolved lib file names, not tsconfig-style ids.
const libDir = path.dirname(ts.getDefaultLibFilePath({ target: ts.ScriptTarget.ES2022 }))
const libs = (...names) => names.map((name) => path.join(libDir, name))

const common = {
  strict: true,
  noFallthroughCasesInSwitch: true,
  forceConsistentCasingInFileNames: true,
  skipLibCheck: true,
  esModuleInterop: true,
  allowSyntheticDefaultImports: true,
  resolveJsonModule: true,
  sourceMap: true,
  inlineSources: false,
  noEmitOnError: false
}

const targets = [
  {
    name: 'main',
    roots: ['src/main', 'src/preload', 'src/shared'],
    options: {
      ...common,
      module: ts.ModuleKind.CommonJS,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      target: ts.ScriptTarget.ES2022,
      lib: libs('lib.es2022.d.ts'),
      types: ['node'],
      rootDir: path.join(appRoot, 'src'),
      outDir: outRoot,
      baseUrl: appRoot,
      paths: { '@shared/*': ['src/shared/*'] }
    }
  },
  {
    name: 'renderer',
    roots: ['src/renderer'],
    skipDirs: ['styles'],
    options: {
      ...common,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ES2022,
      lib: libs('lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'),
      types: [],
      rootDir: path.join(appRoot, 'src/renderer'),
      outDir: path.join(outRoot, 'renderer'),
      baseUrl: appRoot,
      paths: { '@shared/*': ['src/shared/*'] }
    }
  }
]

function collect(dir, acc, skipDirs = []) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (skipDirs.includes(entry.name)) continue
      collect(full, acc, skipDirs)
    } else if (/\.(ts|tsx|mts|cts)$/.test(entry.name)) {
      acc.push(full)
    }
  }
}

function formatDiagnostics(diagnostics) {
  return ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (f) => f,
    getCurrentDirectory: () => appRoot,
    getNewLine: () => '\n'
  })
}

function compileTarget(target, emit) {
  const rootNames = []
  for (const root of target.roots) collect(path.join(appRoot, root), rootNames, target.skipDirs ?? [])
  const program = ts.createProgram({ rootNames, options: target.options })
  const diagnostics = [...ts.getPreEmitDiagnostics(program)]
  if (emit) {
    const result = program.emit()
    diagnostics.push(...result.diagnostics)
  }
  return { diagnostics, fileCount: rootNames.length }
}

function copyRendererAssets() {
  const rendererOut = path.join(outRoot, 'renderer')
  fs.mkdirSync(rendererOut, { recursive: true })
  fs.copyFileSync(path.join(appRoot, 'src/renderer/index.html'), path.join(rendererOut, 'index.html'))

  const vendor = path.join(rendererOut, 'vendor')
  fs.rmSync(vendor, { recursive: true, force: true })
  for (const [from, to] of [
    ['node_modules/preact/dist/preact.mjs', 'vendor/preact/dist/preact.mjs'],
    ['node_modules/preact/hooks/dist/hooks.mjs', 'vendor/preact/hooks/dist/hooks.mjs'],
    ['node_modules/htm/dist/htm.module.js', 'vendor/htm/htm.module.js']
  ]) {
    const dest = path.join(rendererOut, to)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(path.join(appRoot, from), dest)
  }

  const styles = path.join(appRoot, 'src/renderer/styles')
  if (fs.existsSync(styles)) copyDir(styles, path.join(rendererOut, 'styles'))

  // Images the page references directly (the titlebar mark).
  const imageAssets = path.join(appRoot, 'src/renderer/assets')
  if (fs.existsSync(imageAssets)) copyDir(imageAssets, path.join(rendererOut, 'assets'))

  // Plain-JS assets the browser loads directly (audio worklets are not TS).
  const audioAssets = path.join(appRoot, 'src/renderer/audio')
  if (fs.existsSync(audioAssets)) {
    for (const entry of fs.readdirSync(audioAssets, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue
      const dest = path.join(rendererOut, 'audio', entry.name)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(path.join(audioAssets, entry.name), dest)
    }
  }

  rewriteBareSpecifiers(rendererOut)
}

/**
 * The page has no bundler and no import map, so bare specifiers emitted by tsc
 * are rewritten to absolute app:// paths pointing at the vendored ESM builds.
 */
const specifierMap = [
  ['preact/hooks', '/vendor/preact/hooks/dist/hooks.mjs'],
  ['preact', '/vendor/preact/dist/preact.mjs'],
  ['htm', '/vendor/htm/htm.module.js']
]

function rewriteBareSpecifiers(root) {
  const files = []
  collectAll(root, files, (file) => file.endsWith('.js') || file.endsWith('.mjs'))
  for (const file of files) {
    let source = fs.readFileSync(file, 'utf8')
    const before = source
    for (const [specifier, target] of specifierMap) {
      source = source.split(`"${specifier}"`).join(`"${target}"`)
      source = source.split(`'${specifier}'`).join(`'${target}'`)
    }
    source = source.replace(
      /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])(\.{1,2}\/[^"']*)\2/g,
      (match, lead, quote, specifier) => {
        if (/\.(m?js|json|css)$/.test(specifier)) return match
        const resolved = resolveRelative(file, root, specifier)
        return `${lead}${quote}${resolved}${quote}`
      }
    )
    if (source !== before) fs.writeFileSync(file, source)
  }
}

/**
 * Browsers need explicit file extensions; tsc keeps the extensionless specifier
 * that TypeScript resolves itself.
 */
function resolveRelative(fromFile, root, specifier) {
  const asFile = path.resolve(path.dirname(fromFile), specifier)
  if (fs.existsSync(`${asFile}.js`)) return `${specifier}.js`
  if (fs.existsSync(path.join(asFile, 'index.js'))) return `${specifier}/index.js`
  if (fs.existsSync(asFile)) return specifier
  return `${specifier}.js`
}

function collectAll(dir, acc, predicate) {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) collectAll(full, acc, predicate)
    else if (predicate(full)) acc.push(full)
  }
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name)
    const dest = path.join(to, entry.name)
    if (entry.isDirectory()) copyDir(src, dest)
    else fs.copyFileSync(src, dest)
  }
}

function runOnce(emit) {
  let failed = false
  for (const target of targets) {
    const started = Date.now()
    const { diagnostics, fileCount } = compileTarget(target, emit)
    const errors = diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error)
    if (diagnostics.length > 0) process.stdout.write(formatDiagnostics(diagnostics) + '\n')
    if (errors.length > 0) failed = true
    console.log(
      `[build] ${target.name}: ${errors.length} error(s)${emit ? `, ${fileCount} source file(s)` : ''} in ${Date.now() - started}ms`
    )
  }
  if (emit && !failed) {
    copyRendererAssets()
    // Helper scripts that the main process spawns at runtime.
const helperScripts = path.join(appRoot, 'scripts')
const watcher = path.join(helperScripts, 'live-captions-watch.ps1')
if (fs.existsSync(watcher)) fs.copyFileSync(watcher, path.join(outRoot, 'live-captions-watch.ps1'))

console.log('[build] renderer assets copied')
  }
  return !failed
}

const ok = runOnce(!checkOnly)
if (!ok) process.exitCode = 1


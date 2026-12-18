import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { LocalWhisper, RemoteWhisper } from './engines/asr'
import { LocalLlama, RemoteLlm, type ChatMessage } from './engines/llm'
import { buildSummaryMessages } from './ai/prompts'
import { decodeWav } from './audio/wav'
import { Store } from './db'
import { AiService } from './ai/service'
import { translateNote } from './ai/translate'
import { seedDemoData } from './demo-data'
import { Recorder } from './pipeline'
import { defaultSettings } from './settings'
import type { AppSettings } from '@shared/types'

/**
 * Headless checks used while building: run the real engine code paths without a
 * window, print one JSON line, then exit. Enabled through GC_SELFTEST_* env vars.
 */
export async function runSelfTest(): Promise<boolean> {
  if (process.env.GC_SELFTEST_INSTALL) {
    const id = process.env.GC_SELFTEST_INSTALL
    const target = process.env.GC_LOG
    const emit = (row: Record<string, unknown>) => {
      if (!target) return
      try {
        fs.appendFileSync(target, `[selftest] ${JSON.stringify(row)}\n`)
      } catch {
        /* best effort */
      }
    }
    const { downloadModel } = await import('./models')
    let lastMark = 0
    const result = await downloadModel(id, (progress) => {
      if (progress.receivedBytes - lastMark < 8_000_000 && !progress.done) return
      lastMark = progress.receivedBytes
      emit({ kind: 'install-progress', id, percent: Math.round((progress.receivedBytes / Math.max(1, progress.totalBytes)) * 100), done: progress.done })
    })
    emit({ kind: 'install', id, ok: result.ok, path: result.path, error: result.error })
    setTimeout(() => app.quit(), 200)
    return true
  }
  const asrPath = process.env.GC_SELFTEST_ASR
  const llmPrompt = process.env.GC_SELFTEST_LLM
  const summaryPath = process.env.GC_SELFTEST_SUMMARY
  const restartTest = process.env.GC_SELFTEST_RESTART
const pipelinePath = process.env.GC_SELFTEST_PIPELINE
  const noteTest = process.env.GC_SELFTEST_NOTE
  const translateTest = process.env.GC_SELFTEST_TRANSLATE

  if (!asrPath && !llmPrompt && !summaryPath && !pipelinePath && !noteTest && !translateTest && !restartTest && !process.env.GC_SELFTEST_ONCE) return false

  const log = (payload: unknown) => {
    const line = typeof payload === 'string' ? payload : JSON.stringify(payload)
    const text = `[selftest] ${line}\n`
    if (process.env.GC_LOG) {
      try {
        fs.appendFileSync(process.env.GC_LOG, text)
      } catch {
        /* ignore */
      }
    }
    try {
      process.stdout.write(text)
    } catch {
      /* Windows GUI binaries have no usable stdout */
    }
  }

  try {
    if (process.env.GC_SELFTEST_ONCE) {
      const file = process.env.GC_SELFTEST_DB ?? 'selftest-once.db'
      const dbPath = path.isAbsolute(file) ? file : path.join(app.getPath('userData'), file)
      if (fs.existsSync(dbPath)) fs.rmSync(dbPath)
      const store = new Store(dbPath)
      const settings = {
        ...store.getSettings(defaultSettings),
        autoSummarize: true
      }
      const recorder = new Recorder()
      const ai = new AiService(store, () => settings, () => undefined)
      let summaryFailed = false
      const spoolDir = path.join(app.getPath('userData'), 'spool')
      recorder.onBatchComplete = (id) => {
        log({ kind: 'once-batch-complete', segments: store.listSegments(id).length })
        if (settings.autoSummarize) {
          void ai.summarizeNote(id).catch((error) => {
            summaryFailed = true
            log({ kind: 'once-summary-error', message: String(error) })
          })
        }
      }
      const { pcm } = decodeWav(fs.readFileSync(process.env.GC_SELFTEST_ONCE as string))
      const note = store.createNote({ title: 'Once', source: 'meeting', startedAt: Date.now() })
      await recorder.start(store, settings, { noteId: note.id, mic: true, system: false, spoolDir })
      const chunk = 1600
      for (let index = 0; index < pcm.length; index += chunk) {
        recorder.push('mic', pcm.subarray(index, Math.min(index + chunk, pcm.length)))
        await new Promise((resolve) => setTimeout(resolve, 2))
      }
      const began = Date.now()
      await recorder.stop()
      log({ kind: 'once', stopMs: Date.now() - began, activeAfterStop: recorder.current.active })
      const spoolFiles = fs.existsSync(spoolDir) ? fs.readdirSync(spoolDir) : []
      log({
        kind: 'once-spool',
        files: spoolFiles.map((name) => ({ name, bytes: fs.statSync(path.join(spoolDir, name)).size }))
      })
      const deadline = Date.now() + 180_000
      let summary = ''
      while (Date.now() < deadline) {
        summary = store.getNote(note.id)?.summary ?? ''
        if (summary || summaryFailed) break
        await new Promise((resolve) => setTimeout(resolve, 1500))
      }
      log({
        kind: 'once-summary',
        elapsedMs: Date.now() - began,
        segments: store.listSegments(note.id).length,
        summaryChars: summary.length,
        sample: summary.slice(0, 60)
      })
      store.close()
      app.quit()
      return true
    }
    if (translateTest) {
      const file = process.env.GC_SELFTEST_DB ?? 'selftest-translate.db'
      const dbPath = path.isAbsolute(file) ? file : path.join(app.getPath('userData'), file)
      if (fs.existsSync(dbPath)) fs.rmSync(dbPath)
      const store = new Store(dbPath)
      const settings = {
        theme: 'wolf',
        live: {
          enabled: false,
          mode: 'auto',
          answerStyle: 'short',
          persona: '',
          resumeText: '',
          minQuestionChars: 14,
          cooldownMs: 2500,
          hideFromCapture: true,
          showOverlayCard: true
        },
        livePartials: true,
        captionsAuto: false,
        captionsOpacity: 0.72,
        captionsAlwaysOnTop: true,
        transcribeSystemAudio: false,
        noiseSuppression: false,
        autoDetectMeetings: false,
        autoSummarize: false,
        liveNotes: false,
        vadSensitivity: 'normal',
        latency: 'instant',
        startAtLogin: false,
        transcriptionLanguage: 'en',
        summaryLanguage: 'en',
        jargon: [],
        retentionDays: null,
        exportDir: null,
        hotkeys: {
          recordToggle: 'CommandOrControl+Alt+R',
          captionsToggle: 'CommandOrControl+Alt+L',
          newNote: 'CommandOrControl+Alt+N',
          search: 'CommandOrControl+Alt+F',
          chat: 'CommandOrControl+Alt+C',
          settings: 'CommandOrControl+Alt+,',
          answerNow: 'CommandOrControl+Alt+A'
        },
        engines: {
          asr: { engine: 'local-whisper', modelId: 'ggml-base.en-q5_1.bin', language: 'en' },
          llm: { engine: 'local-llama', model: (process.env.GC_MODEL ?? 'qwen2.5-3b-instruct-q4_k_m.gguf'), temperature: 0.2, maxTokens: 1024 }
        }
      } as AppSettings
      const ai = new AiService(store, () => settings, () => undefined)
      seedDemoData(store)
      const note = store.listNotes()[0]
      const started = Date.now()
      const lang = (process.env.GC_TRANSLATE_LANG as 'en' | 'es') ?? 'es'
      const result = await translateNote(ai, note.id, lang, (done, total) => {
        log({ kind: 'translate-progress', done, total })
      })
      log({
        kind: 'translate',
        elapsedMs: Date.now() - started,
        lines: result.lines,
        summary: result.summary,
        sample: store.listSegmentTranslations(note.id, lang).slice(0, 2),
        summarySample: (store.getNoteTranslation(note.id, lang) ?? '').slice(0, 120)
      })
      await ai.release()
      app.quit()
      return true
    }

    if (pipelinePath) {
      const dbPath = path.join(app.getPath('userData'), 'selftest-pipeline.db')
      const store = new Store(dbPath)
      const settings: AppSettings = {
        theme: 'wolf',
        live: {
          enabled: false,
          mode: 'manual',
          answerStyle: 'short',
          persona: '',
          resumeText: '',
          minQuestionChars: 14,
          cooldownMs: 2500,
          hideFromCapture: true,
          showOverlayCard: true
        },
        livePartials: process.env.GC_SELFTEST_PARTIALS === '1',
        captionsAuto: false,
        captionsOpacity: 0.72,
        captionsAlwaysOnTop: true,
        transcribeSystemAudio: false,
        noiseSuppression: false,
        autoDetectMeetings: false,
      autoSummarize: false,
      liveNotes: false,
      vadSensitivity: 'normal',
      latency: 'instant',
        startAtLogin: false,
        transcriptionLanguage: 'en',
        summaryLanguage: 'en',
        jargon: [],
        retentionDays: null,
        exportDir: null,
    hotkeys: { recordToggle: 'CommandOrControl+Alt+R', captionsToggle: 'CommandOrControl+Alt+L', newNote: 'CommandOrControl+Alt+N', search: 'CommandOrControl+Alt+F', chat: 'CommandOrControl+Alt+C', settings: 'CommandOrControl+Alt+,', answerNow: 'CommandOrControl+Alt+A' },
    engines: {
          asr: { engine: 'local-whisper', modelId: process.env.GC_SELFTEST_ASR_MODEL ?? 'ggml-small.en-q5_1', language: 'en' },
          llm: { engine: 'local-llama', model: 'qwen2.5-3b-instruct-q4_k_m', temperature: 0.2, maxTokens: 1024 }
        }
      }
      const note = store.createNote({ title: 'Pipeline self test', source: 'meeting', startedAt: Date.now() })
      const recorder = new Recorder()
      const startedAt = Date.now()
      await recorder.start(store, settings, { noteId: note.id, mic: true, system: false })

      const { pcm } = decodeWav(fs.readFileSync(pipelinePath as string))
      const chunk = 1600
      // Realtime mode feeds the clip at true playback speed so the provisional
      // row throttle behaves the way it does in a live meeting.
      const realtime = process.env.GC_SELFTEST_REALTIME === '1'
      const gap = realtime ? 100 : 5
      const startedPushAt = Date.now()
      const partialSeenAt: number[] = []
      const timer = setInterval(() => {
        const count = recorder.current.partials
        while (partialSeenAt.length < count) partialSeenAt.push(Date.now() - startedPushAt)
      }, 50)
      for (let index = 0; index < pcm.length; index += chunk) {
        recorder.push('mic', pcm.subarray(index, Math.min(index + chunk, pcm.length)))
        await new Promise((resolve) => setTimeout(resolve, gap))
      }
      clearInterval(timer)
      await recorder.stop()

      log({ kind: 'pipeline-state', state: recorder.current })

      const segments = store.listSegments(note.id)
      log({
        kind: 'pipeline',
        elapsedMs: Date.now() - startedAt,
        samples: pcm.length,
        segments: segments.length,
        partials: recorder.current.partials,
        partialsAtMs: partialSeenAt,
        lines: segments.map((segment) => `[${Math.round(segment.startMs / 1000)}s ${segment.speaker}] ${segment.text}`)
      })
      store.close()
    }


    if (restartTest) {
      const dbPath = path.join(app.getPath('userData'), 'selftest-restart.db')
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(dbPath + suffix)
        } catch {
          // fresh file
        }
      }
      const store = new Store(dbPath)
      const settings = JSON.parse(process.env.GC_SELFTEST_SETTINGS ?? 'null') ?? {
        transcriptionLanguage: 'en',
        autoSummarize: false,
        livePartials: true,
        vadSensitivity: 'normal',
        latency: 'instant',
        engines: {
          asr: { engine: 'local-whisper', modelId: 'ggml-base.en-q5_1', language: 'en' },
          llm: { engine: 'local-llama', model: 'qwen2.5-3b-instruct-q4_k_m', temperature: 0.2, maxTokens: 1024 }
        }
      }
      const { pcm } = decodeWav(fs.readFileSync(restartTest as string))
      const recorder = new Recorder()
      const notes: Array<{ id: string; label: string }> = []
      const session = async (label: string, sample: number) => {
        const note = store.createNote({ title: `Restart ${label}`, source: 'meeting', startedAt: Date.now() })
        notes.push({ id: note.id, label })
        const began = Date.now()
        const state = await recorder.start(store, settings, { noteId: note.id, mic: true, system: false })
        const startMs = Date.now() - began
        const chunk = 1600
        for (let index = 0; index < pcm.length; index += chunk) {
          recorder.push('mic', pcm.subarray(index, Math.min(index + chunk, pcm.length)))
          await new Promise((resolve) => setTimeout(resolve, 2))
        }
        const stopBegan = Date.now()
        // Fast stop: the pipeline finishes the tail in the background so the next
        // meeting can start immediately.
        await recorder.stop()
        const stopMs = Date.now() - stopBegan
        log({
          kind: 'restart-session',
          label,
          sample,
          startMs,
          stopMs,
          activeAfterStop: recorder.current.active,
          segmentsNow: store.listSegments(note.id).length,
          startState: state.sources
        })
      }
      await session('one', 1)
      await session('two', 2)
      await session('three', 3)
      const settled = Date.now() + 150_000
      while (Date.now() < settled) {
        const counts = notes.map((entry) => store.listSegments(entry.id).length)
        if (counts.every((count) => count >= 5)) break
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      log({
        kind: 'restart-final',
        elapsedMs: Date.now() - (settled - 150_000),
        perNote: notes.map((entry) => ({ label: entry.label, segments: store.listSegments(entry.id).length }))
      })
      store.close()
    }
    if (noteTest) {
      const dbPath = path.join(app.getPath('userData'), 'selftest-note.db')
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.unlinkSync(dbPath + suffix)
        } catch {
          /* fresh database */
        }
      }
      const store = new Store(dbPath)
      seedDemoData(store)
      const settings: AppSettings = {
        theme: 'wolf',
        live: {
          enabled: false,
          mode: 'auto',
          answerStyle: 'short',
          persona: '',
          resumeText: '',
          minQuestionChars: 14,
          cooldownMs: 2500,
          hideFromCapture: true,
          showOverlayCard: true
        },
        transcribeSystemAudio: false,
        noiseSuppression: false,
        autoDetectMeetings: false,
        autoSummarize: false,
        livePartials: process.env.GC_SELFTEST_PARTIALS === '1',
        captionsAuto: false,
        captionsOpacity: 0.72,
        captionsAlwaysOnTop: true,
      liveNotes: false,
      vadSensitivity: 'normal',
      latency: 'instant',
        startAtLogin: false,
        transcriptionLanguage: 'en',
        summaryLanguage: 'en',
        jargon: [],
        retentionDays: null,
        exportDir: null,
    hotkeys: { recordToggle: 'CommandOrControl+Alt+R', captionsToggle: 'CommandOrControl+Alt+L', newNote: 'CommandOrControl+Alt+N', search: 'CommandOrControl+Alt+F', chat: 'CommandOrControl+Alt+C', settings: 'CommandOrControl+Alt+,', answerNow: 'CommandOrControl+Alt+A' },
    engines: {
          asr: { engine: 'local-whisper', modelId: 'ggml-base.en-q5_1.bin', language: 'en' },
          llm: { engine: 'local-llama', model: 'qwen2.5-3b-instruct-q4_k_m.gguf', temperature: 0.2, maxTokens: 1200 }
        }
      }
      // Validate the engines the user actually picked, unless forced local.
      const profileDb = path.join(app.getPath('userData'), 'shelow.db')
      if (process.env.GC_SELFTEST_LOCAL !== '1' && fs.existsSync(profileDb)) {
        try {
          Object.assign(settings, new Store(profileDb).getSettings(settings))
          log({ kind: 'profile', used: true, asr: settings.engines.asr.engine, llm: settings.engines.llm.engine, model: settings.engines.llm.model })
        } catch (error) {
          log({ kind: 'profile', used: false, error: error instanceof Error ? error.message : String(error) })
        }
      }      const events: string[] = []
      const ai = new AiService(
        store,
        () => settings,
        (event) => {
          if (event.type === 'summary-start' || event.type === 'summary-done' || event.type === 'chat-done' || event.type === 'ai-error') {
            events.push(event.type)
          }
        }
      )
      const target = store.listNotes().find((candidate) => store.listSegments(candidate.id).length > 0)
      if (!target) throw new Error('demo data has no transcript')
      const startedAt = Date.now()
      const summary = await ai.summarizeNote(target.id)
      log({ kind: 'note-summary', noteId: target.id, elapsedMs: Date.now() - startedAt, length: summary.length, events, summary: summary.slice(0, 1600) })
      const answer = await ai.chat(target.id, 'What did we decide, and who owns what?')
      log({ kind: 'note-chat', elapsedMs: Date.now() - startedAt, answer: answer.slice(0, 1200) })
      const recipe = await ai.runRecipe(target.id, 'Action items', 'List every action item with its owner as a markdown task list.')
      log({ kind: 'note-recipe', title: recipe.title, length: recipe.summary.length })
      ai.dispose()
      store.close()
    }
    if (asrPath) {
      const wav = fs.readFileSync(asrPath)
      const engine = process.env.GC_SELFTEST_REMOTE_KEY
        ? new RemoteWhisper({
            provider: 'groq',
            apiKey: process.env.GC_SELFTEST_REMOTE_KEY,
            model: process.env.GC_SELFTEST_REMOTE_MODEL
          })
        : new LocalWhisper()
      const result = await engine.transcribe(wav, { language: process.env.GC_ASR_LANG ?? 'en' })
      log({ kind: 'asr', engine: result.engine, elapsedMs: result.elapsedMs, text: result.text })
      await engine.stop()
    }

    if (llmPrompt) {
      const engine = new LocalLlama()
      const started = Date.now()
      let firstTokenMs = -1
      const messages: ChatMessage[] = [{ role: 'user', content: llmPrompt }]
      const text = await engine.chat(messages, { maxTokens: 220, temperature: 0.2 }, () => {
        if (firstTokenMs < 0) firstTokenMs = Date.now() - started
      })
      log({ kind: 'llm', engine: engine.id, firstTokenMs, totalMs: Date.now() - started, text })
      await engine.stop()
    }

    if (summaryPath) {
      const transcript = fs.readFileSync(summaryPath, 'utf8')
      const engine = process.env.GC_SELFTEST_REMOTE_KEY
        ? new RemoteLlm({
            baseUrl: process.env.GC_SELFTEST_REMOTE_URL ?? 'https://api.groq.com/openai/v1',
            apiKey: process.env.GC_SELFTEST_REMOTE_KEY,
            model: process.env.GC_SELFTEST_REMOTE_MODEL ?? 'llama-3.3-70b-versatile',
            provider: 'remote'
          })
        : new LocalLlama()
      const started = Date.now()
      const text = await engine.chat(
        buildSummaryMessages({
          note: { title: process.env.GC_SELFTEST_TITLE ?? 'Weekly product sync', attendees: [], startedAt: Date.now() },
          transcript
        }),
        { maxTokens: 700, temperature: 0.2 }
      )
      log({ kind: 'summary', engine: engine.id, elapsedMs: Date.now() - started, text })
      await engine.stop()
    }
  } catch (error) {
    log({ kind: 'error', message: error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error) })
  }

  app.quit()
  return true
}




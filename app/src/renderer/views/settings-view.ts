import { useEffect, useState } from 'preact/hooks'
import type {
  AppSettings,
  AsrEngine,
  EngineTestResult,
  HotkeyAction,
  LlmEngine,
  ModelProgress,
  ModelStatusInfo,
  ShortcutEntry
} from '@shared/types'
import { html } from '../ui/htm'
import { Icon } from '../ui/icons'
import { api } from '../api'
import { store, toast, useStore } from '../state/store'
import { friendlyError, reportError } from '../ui/errors'
import { listAudioInputs, testMicrophone } from '../audio/capture'
import { LANGUAGES, normaliseLang, type Lang } from '../i18n'
import { t } from '../t'

/** Whisper takes ONE language per call; `auto` lets it detect it on every chunk. */
const SPOKEN_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish — Español' },
  { code: 'en+es', label: 'English + Spanish — only these two' },
  { code: 'auto', label: 'Auto — detect the language (multilingual)' },
  { code: 'fr', label: 'French — Français' },
  { code: 'de', label: 'German — Deutsch' },
  { code: 'pt', label: 'Portuguese — Português' },
  { code: 'it', label: 'Italian — Italiano' },
  { code: 'nl', label: 'Dutch — Nederlands' },
  { code: 'ru', label: 'Russian — Русский' },
  { code: 'uk', label: 'Ukrainian — Українська' },
  { code: 'zh', label: 'Chinese — 中文' },
  { code: 'ja', label: 'Japanese — 日本語' },
  { code: 'ko', label: 'Korean — 한국어' },
  { code: 'ar', label: 'Arabic — العربية' },
  { code: 'hi', label: 'Hindi — हिन्दी' },
  { code: 'tr', label: 'Turkish — Türkçe' },
  { code: 'vi', label: 'Vietnamese — Tiếng Việt' },
  { code: 'th', label: 'Thai — ไทย' },
  { code: 'id', label: 'Indonesian' },
  { code: 'ms', label: 'Malay' },
  { code: 'pl', label: 'Polish — Polski' },
  { code: 'sv', label: 'Swedish — Svenska' },
  { code: 'da', label: 'Danish — Dansk' },
  { code: 'no', label: 'Norwegian — Norsk' },
  { code: 'fi', label: 'Finnish — Suomi' },
  { code: 'cs', label: 'Czech — Čeština' },
  { code: 'hu', label: 'Hungarian — Magyar' },
  { code: 'ro', label: 'Romanian — Română' },
  { code: 'el', label: 'Greek — Ελληνικά' },
  { code: 'he', label: 'Hebrew — עברית' }
]

function formatSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

interface EngineOption<T extends string> {
  id: T
  label: string
  hint: string
  icon: 'cpu' | 'cloud' | 'sparkle' | 'captions'
}

const TIER_LABEL: Record<string, string> = {
  lightweight: 'Lightest',
  fast: 'Fastest',
  balanced: 'Balanced',
  quality: 'Best quality',
  max: 'Maximum quality'
}

const asrEngines: EngineOption<AsrEngine>[] = [
  { id: 'windows-captions', label: 'Windows captions', hint: 'Built into Windows · instant, offline', icon: 'captions' },
  { id: 'local-whisper', label: 'On this device', hint: 'Whisper · private, no network', icon: 'cpu' },
  { id: 'groq-whisper', label: 'Groq Whisper', hint: 'Free key · fastest, cloud', icon: 'cloud' },
  { id: 'openai-whisper', label: 'OpenAI Whisper', hint: 'Your key · paid, cloud', icon: 'cloud' }
]

const llmEngines: EngineOption<LlmEngine>[] = [
  { id: 'local-llama', label: 'On this device', hint: 'llama.cpp · private, offline', icon: 'cpu' },
  { id: 'groq', label: 'Groq', hint: 'Free key · very fast', icon: 'cloud' },
  { id: 'gemini', label: 'Google Gemini', hint: 'Free key from AI Studio', icon: 'cloud' },
  { id: 'ollama', label: 'Ollama', hint: 'Home server on this PC', icon: 'cpu' },
  { id: 'openai-compatible', label: 'Custom endpoint', hint: 'OpenAI, DeepSeek, LM Studio, OpenRouter', icon: 'cloud' }
]

const llmDefaults: Record<LlmEngine, { model: string; baseUrl: string }> = {
  'local-llama': { model: 'qwen2.5-3b-instruct-q4_k_m.gguf', baseUrl: '' },
  ollama: { model: 'qwen2.5:7b-instruct', baseUrl: 'http://127.0.0.1:11434/v1' },
  gemini: { model: 'gemini-3.8-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  groq: { model: 'openai/gpt-oss-120b', baseUrl: 'https://api.groq.com/openai/v1' },
  'openai-compatible': { model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1' }
}

const asrDefaults: Record<AsrEngine, string> = {
  'windows-captions': '',
  'local-whisper': 'ggml-base.en-q5_1.bin',
  'groq-whisper': 'whisper-large-v3-turbo',
  'openai-whisper': 'whisper-1'
}

const hotkeyLabels: { id: HotkeyAction; label: string }[] = [
  { id: 'recordToggle', label: 'Start / stop recording' },
  { id: 'answerNow', label: 'Answer the last question' },
  { id: 'captionsToggle', label: 'Show / hide caption window' },
  { id: 'newNote', label: 'New note' },
  { id: 'search', label: 'Search' },
  { id: 'chat', label: 'Open chat' },
  { id: 'settings', label: 'Open settings' }
]

function accelerator(event: KeyboardEvent): string | null {
  const key = event.key
  if (['Control', 'Alt', 'Shift', 'Meta', 'CapsLock', 'Tab'].includes(key)) return null
  const parts: string[] = []
  if (event.ctrlKey) parts.push('CommandOrControl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey) parts.push('Super')
  const named: Record<string, string> = {
    ' ': 'Space',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Escape: 'Escape',
    Enter: 'Return',
    Backspace: 'Backspace',
    Delete: 'Delete'
  }
  const main = named[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  if (!parts.length && !/[F]\d{1,2}$/.test(main)) return null
  parts.push(main)
  return parts.join('+')
}

function prettyKeys(value: string): string {
  return value
    .replace('CommandOrControl', 'Ctrl')
    .replace('Super', 'Win')
    .replace('Return', 'Enter')
    .split('+')
    .join(' + ')
}

export function SettingsView() {
  const settings = useStore((s) => s.settings)
  const live = settings.live
  const appInfo = useStore((s) => s.appInfo)
  const [models, setModels] = useState<ModelStatusInfo[]>([])
  const [progress, setProgress] = useState<Record<string, ModelProgress>>({})
  const [exportDir, setExportDir] = useState('')
  const [shortcuts, setShortcuts] = useState<ShortcutEntry[]>([])
  const [testing, setTesting] = useState<Record<string, boolean>>({})
  const [results, setResults] = useState<Record<string, EngineTestResult>>({})
  const [capturing, setCapturing] = useState<HotkeyAction | null>(null)
  const [section, setSection] = useState<string>('transcription')
  const openSection = (key: string) => {
    setSection(key)
    requestAnimationFrame(() => {
      const scroller = document.querySelector('.settings')
      if (scroller) scroller.scrollTop = 0
    })
  }
  const [microphones, setMicrophones] = useState<Array<{ deviceId: string; label: string }>>([])
  const [micBusy, setMicBusy] = useState(false)
  const [micResult, setMicResult] = useState<{ ok: boolean; peak: number; label: string; error?: string } | null>(null)

  async function runMicTest(): Promise<void> {
    setMicBusy(true)
    setMicResult(null)
    try {
      const result = await testMicrophone(settings.microphoneDeviceId ?? null, 2500)
      setMicResult(result)
      if (result.ok) toast('Microphone is picking up sound', 'success')
      else toast(result.error ? friendlyError(result.error) : 'Microphone stayed silent', 'error')
    } catch (error) {
      setMicResult({ ok: false, peak: 0, label: '', error: (error as Error).message })
    } finally {
      setMicBusy(false)
      void listAudioInputs().then(setMicrophones).catch(() => undefined)
    }
  }

  useEffect(() => {
    void refreshModels()
    void listAudioInputs().then(setMicrophones).catch(() => undefined)
    void api?.exportDir?.().then(setExportDir).catch(() => undefined)
    void api?.listShortcuts?.().then(setShortcuts).catch(() => undefined)
    const dispose = api?.onModelProgress?.((item) => {
      setProgress((current) => ({ ...current, [item.id]: item }))
      if (item.done) void refreshModels()
    })
    return () => dispose?.()
  }, [])

  async function refreshModels(): Promise<void> {
    if (!api?.listModels) return
    try {
      setModels((await api.listModels?.()) ?? [])
    } catch {
      /* the list is advisory */
    }
  }

  async function save(next: AppSettings): Promise<void> {
    store.set({ settings: next })
    try {
      await api.saveSettings(next)
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    }
  }

  function patch(changes: Partial<AppSettings>): void {
    void save({ ...settings, ...changes })
  }

  function patchAsr(changes: Partial<AppSettings['engines']['asr']>): void {
    void save({ ...settings, engines: { ...settings.engines, asr: { ...settings.engines.asr, ...changes } } })
  }

  function patchLlm(changes: Partial<AppSettings['engines']['llm']>): void {
    void save({ ...settings, engines: { ...settings.engines, llm: { ...settings.engines.llm, ...changes } } })
  }

  function patchLive(changes: Partial<AppSettings['live']>): void {
    void save({ ...settings, live: { ...settings.live, ...changes } })
  }

  function patchEngines(changes: Partial<AppSettings['engines']>): void {
    void save({ ...settings, engines: { ...settings.engines, ...changes } })
  }

  function patchLiveLlm(changes: Partial<NonNullable<AppSettings['engines']['liveLlm']>>): void {
    const current = settings.engines.liveLlm ?? { engine: settings.engines.llm.engine, model: settings.engines.llm.model }
    void save({ ...settings, engines: { ...settings.engines, liveLlm: { ...current, ...changes } } })
  }

  /** 'same' clears the override; an engine id starts one from that provider's defaults. */
  function chooseLiveModel(value: string): void {
    if (value === 'same') {
      patchEngines({ liveLlm: undefined })
      setResults((r) => ({ ...r, live: undefined as unknown as EngineTestResult }))
      return
    }
    if (value === 'custom') {
      void pickLiveModel()
      return
    }
    const engine = value as LlmEngine
    const preset = llmDefaults[engine]
    // Same provider as the notes engine? Then its key already works here.
    const reuseKey = settings.engines.llm.engine === engine ? settings.engines.llm.apiKey : undefined
    patchEngines({ liveLlm: { engine, model: preset.model, baseUrl: preset.baseUrl || undefined, apiKey: reuseKey } })
    setResults((r) => ({ ...r, live: undefined as unknown as EngineTestResult }))
  }

  async function pickLiveModel(): Promise<void> {
    if (!api?.pickModel) return
    const picked = await api.pickModel('llm')
    if (!picked) return
    patchLiveLlm({ engine: 'local-llama', customModelPath: picked })
    toast(`Live answers will use ${picked.split(/[\\/]/).pop()}`, 'success')
  }

  function chooseAsr(engine: AsrEngine): void {
    const current = settings.engines.asr
    const isLocal = engine === 'local-whisper'
    patchAsr({
      engine,
      modelId: isLocal ? (current.customModelPath ? current.modelId : asrDefaults[engine]) : asrDefaults[engine],
      language: current.language || settings.transcriptionLanguage
    })
    setResults((r) => ({ ...r, asr: undefined as unknown as EngineTestResult }))
  }

  function chooseLlm(engine: LlmEngine): void {
    const preset = llmDefaults[engine]
    patchLlm({
      engine,
      model: preset.model,
      baseUrl: preset.baseUrl || undefined,
      customModelPath: engine === 'local-llama' ? settings.engines.llm.customModelPath : undefined
    })
    setResults((r) => ({ ...r, llm: undefined as unknown as EngineTestResult }))
  }

  async function runTest(kind: 'asr' | 'llm' | 'live'): Promise<void> {
    if (!api?.testEngine) return
    setTesting((t) => ({ ...t, [kind]: true }))
    try {
      const result = await api.testEngine(kind)
      setResults((r) => ({ ...r, [kind]: result }))
    } catch (error) {
      setResults((r) => ({
        ...r,
        [kind]: { ok: false, ms: 0, message: error instanceof Error ? error.message : String(error) }
      }))
    } finally {
      setTesting((t) => ({ ...t, [kind]: false }))
    }
  }

  async function pickModel(kind: 'asr' | 'llm'): Promise<void> {    if (!api?.pickModel) return
    const picked = await api.pickModel(kind)
    if (!picked) return
    if (kind === 'asr') patchAsr({ customModelPath: picked, engine: 'local-whisper' })
    else patchLlm({ customModelPath: picked, engine: 'local-llama' })
    toast(`Using ${picked.split(/[\\/]/).pop()}`, 'success')
  }

  async function changeExportDir(): Promise<void> {
    if (!api?.pickExportDir) return
    const picked = await api.pickExportDir()
    if (!picked) return
    setExportDir(picked)
    toast('Export folder updated', 'success')
  }

  async function bindHotkey(action: HotkeyAction, event: KeyboardEvent): Promise<void> {
    event.preventDefault()
    const value = accelerator(event)
    if (!value) return
    const hotkeys = { ...settings.hotkeys, [action]: value }
    const duplicate = Object.entries(hotkeys).find(([key, accel]) => key !== action && accel === value)
    if (duplicate) {
      toast(`${prettyKeys(value)} is already used by "${duplicate[0]}"`, 'error')
      return
    }
    patch({ hotkeys })
    setCapturing(null)
    const report = await api?.applyHotkeys?.(hotkeys)
    const failed = report?.find((item) => item.action === action && !item.ok)
    if (failed) toast(`Windows refused ${prettyKeys(value)}: ${failed.error ?? 'in use'}`, 'error')
  }

  async function applyAllHotkeys(): Promise<void> {
    const report = await api?.applyHotkeys?.(settings.hotkeys)
    const failed = (report ?? []).filter((item) => !item.ok)
    if (failed.length) toast(`${failed.length} shortcut(s) unavailable — try another combination`, 'error')
    else toast('Shortcuts active', 'success')
  }

  async function updateShortcuts(): Promise<void> {
    setShortcuts((await api?.listShortcuts?.()) ?? [])
  }

  const asr = settings.engines.asr
  const llm = settings.engines.llm
  const liveCfg = settings.engines.liveLlm ?? settings.engines.llm
  const localModels = models.filter((model) => model.kind === 'llm')
  const asrModels = models.filter((model) => model.kind === 'asr')
  const kindLabel = (kind: 'asr' | 'llm') => (kind === 'asr' ? 'transcription' : 'notes')

  async function useModel(model: ModelStatusInfo): Promise<void> {
    if (model.kind === 'asr') {
      await patchAsr({ engine: 'local-whisper', modelId: model.id, customModelPath: undefined })
    } else {
      await patchLlm({ engine: 'local-llama', model: model.id, customModelPath: undefined })
    }
    toast(`${model.name} is now the ${kindLabel(model.kind)} model`, 'success')
  }

  async function installAndUse(model: ModelStatusInfo): Promise<void> {
    if (!model.present) {
      const target = api?.downloadModel?.(model.id)
      if (!target) return
      const result = await target.catch((error: Error) => ({ ok: false, error: error.message }))
      if (!result || !('ok' in result) || !result.ok) {
        toast(`Download failed — ${(result as { error?: string })?.error ?? 'check your connection'}`, 'error')
        return
      }
      setModels((await api.listModels?.()) ?? [])
    }
    await useModel(model)
  }

  function renderModelRow(model: ModelStatusInfo): unknown {
    const job = progress[model.id]
    const percent = job && job.totalBytes ? Math.round((job.receivedBytes / job.totalBytes) * 100) : model.present ? 100 : 0
    const active =
      (model.kind === 'asr' && settings.engines.asr.engine === 'local-whisper' && settings.engines.asr.modelId === model.id && !settings.engines.asr.customModelPath) ||
      (model.kind === 'llm' && settings.engines.llm.engine === 'local-llama' && settings.engines.llm.model === model.id && !settings.engines.llm.customModelPath)
    return html`<div class=${'model' + (active ? ' model--active' : '')}>
      <div class="model__main">
        <div class="model__head">
          <span class="model__name">${model.name}</span>
          <span class=${'tier tier--' + model.tier}>${TIER_LABEL[model.tier]}</span>
          ${model.recommended ? html`<span class="tier tier--pick">Recommended</span>` : null}
          ${active ? html`<span class="tier tier--on">In use</span>` : null}
        </div>
        <span class="model__note">${model.note}</span>
        <span class="model__meta">
          ${formatSize(model.bytes)} · needs ~${model.ramGb} GB RAM · ${model.language === 'multi' ? 'multilingual' : 'English'}
          · <a class="model__link" href=${model.url} target="_blank" rel="noreferrer">direct link</a>
        </span>
        <div class="level"><div class="level__bar" style=${`width:${percent}%`}></div></div>
      </div>
      <div class="model__actions">
        ${job && !job.done
          ? html`<button class="btn btn--primary btn--sm" disabled>${percent}%</button>`
          : model.present
            ? html`<button class="btn btn--ghost btn--sm" onClick=${() => void useModel(model)} disabled=${active}>
                ${active ? 'Active' : 'Use'}
              </button>`
            : html`<button class="btn btn--primary btn--sm" onClick=${() => void installAndUse(model)}>
                Install & use
              </button>`}
      </div>
    </div>`
  }

  return html`<section class="settings">
    <div class="settings__inner">
      <header class="settings__head">
        <h1>${t('Settings')}</h1>
        <p class="muted">Shelow by Alzahr ${appInfo?.version ?? ''}</p>
      </header>

      <nav class="setnav">
        ${(
          [
            ['appearance', 'Appearance', 'sparkle'],
            ['language', 'Language', 'globe'],
            ['live', 'Live copilot', 'bolt'],
            ['transcription', 'Transcription', 'mic'],
            ['notes', 'Notes and summaries', 'sparkle'],
            ['widget', 'Caption widget', 'captions'],
            ['capture', 'Audio capture', 'mic'],
            ['models', 'Local models', 'download'],
            ['shortcuts', 'Shortcuts', 'key'],
            ['files', 'Files and storage', 'folder'],
            ['support', 'Support Shelow', 'heart']
          ] as const
        ).map(
          ([key, label, icon]) => html`<button
            class=${'setnav__item' + (section === key ? ' setnav__item--active' : '')}
            onClick=${() => openSection(key)}
          >
            <${Icon} name=${icon} size=${16} />
            <span>${t(label)}</span>
          </button>`
        )}
      </nav>

      <div class=${'card' + (section === 'appearance' ? ' card--active' : '')} id="sec-appearance">
        <div class="card__head" onClick=${() => openSection('appearance')}>
          <${Icon} name="sparkle" size=${18} />
          <div>
            <h2>${t('Appearance')}</h2>
            <p class="muted">${t('Pick the palette for the app and the caption widget. Black is the default.')}</p>
          </div>
        </div>
        <div class="field">
          <label>${t('Theme')}</label>
          <div class="row-actions">
            ${(
              [
                ['black', 'Black', 'True black, OLED friendly'],
                ['wolf', 'Wolf', 'Warm charcoal from the logo'],
                ['dusk', 'Dusk', 'Neutral dark'],
                ['slate', 'Slate', 'Cool dark'],
                ['sand', 'Sand', 'Warm light'],
                ['system', 'System', 'Follows Windows']
              ] as const
            ).map(
              ([value, label, hint]) => html`<button
                class=${'btn btn--sm ' + ((settings.theme ?? 'black') === value ? 'btn--primary' : 'btn--ghost')}
                title=${hint}
                onClick=${() => patch({ theme: value })}
              >
                ${t(label)}
              </button>`
            )}
          </div>
        </div>
      </div>

      <div class=${'card' + (section === 'language' ? ' card--active' : '')} id="sec-language">
        <div class="card__head" onClick=${() => openSection('language')}>
          <${Icon} name="globe" size=${18} />
          <div>
            <h2>${t('Language')}</h2>
            <p class="muted">
              ${t('Changes the app and the caption widget. The language spoken in meetings is set under Transcription.')}
            </p>
          </div>
        </div>
        <div class="field">
          <label>${t('Interface language')}</label>
          <div class="row-actions">
            ${LANGUAGES.map(
              (language) => html`<button
                class=${'btn btn--sm ' + (normaliseLang(settings.uiLanguage) === language.id ? 'btn--primary' : 'btn--ghost')}
                title=${language.english}
                onClick=${() => patch({ uiLanguage: language.id as Lang })}
              >
                ${language.label}
              </button>`
            )}
          </div>
          <p class="hint">
            ${t('Spanish and Portuguese are complete; French, German and Italian cover the main screens.')}
          </p>
        </div>
      </div>

      <div class=${'card' + (section === 'live' ? ' card--active' : '')} id="sec-live">
        <div class="card__head" onClick=${() => openSection('live')}>
          <${Icon} name="bolt" size=${18} />
          <div>
            <h2>${t('Live copilot')}</h2>
            <p class="muted">
              Listens to the call and drafts what you should say next. Answers are written to be spoken, not read.
            </p>
          </div>
        </div>

        <div class="row-actions row-actions--stack">
          <label class="switch">
            <input
              type="checkbox"
              checked=${live.enabled !== false}
              onChange=${(event: Event) => patchLive({ enabled: (event.target as HTMLInputElement).checked })}
            />
            <span>Answer questions live while a recording runs</span>
          </label>
          <label class="switch">
            <input
              type="checkbox"
              checked=${live.hideFromCapture !== false}
              onChange=${(event: Event) =>
                patchLive({ hideFromCapture: (event.target as HTMLInputElement).checked })}
            />
            <span>Hide the overlay from screen shares and recordings</span>
          </label>
          <label class="switch">
            <input
              type="checkbox"
              checked=${live.showOverlayCard !== false}
              onChange=${(event: Event) =>
                patchLive({ showOverlayCard: (event.target as HTMLInputElement).checked })}
            />
            <span>Show the question and answer card in the floating overlay</span>
          </label>
        </div>

        <div class="row">
          <div class="field">
            <span>When to answer</span>
            <div class="row-actions">
              ${(
                [
                  ['auto', 'Automatic', 'Detects the other side asking something and answers by itself'],
                  ['manual', 'On demand', 'Only answers when you press the hotkey or ask']
                ] as const
              ).map(
                ([value, label, hint]) => html`<button
                  class=${'btn btn--sm ' + (live.mode === value ? 'btn--primary' : 'btn--ghost')}
                  title=${hint}
                  onClick=${() => patchLive({ mode: value })}
                >
                  ${label}
                </button>`
              )}
            </div>
            <span class="hint">Automatic mode needs clean transcription; on a noisy call, on-demand is calmer.</span>
          </div>
          <div class="field">
            <span>Answer length</span>
            <div class="row-actions">
              ${(
                [
                  ['short', 'Short', '2-3 sentences, under 55 words'],
                  ['normal', 'Normal', '3-5 sentences, under 90 words']
                ] as const
              ).map(
                ([value, label, hint]) => html`<button
                  class=${'btn btn--sm ' + (live.answerStyle === value ? 'btn--primary' : 'btn--ghost')}
                  title=${hint}
                  onClick=${() => patchLive({ answerStyle: value })}
                >
                  ${label}
                </button>`
              )}
            </div>
          </div>
        </div>

        <fieldset class="field">
          <span>Answer model</span>
          <div class="row-actions">
            <select
              class="input"
              value=${settings.engines.liveLlm ? liveCfg.engine : 'same'}
              onChange=${(e: Event) => chooseLiveModel((e.target as HTMLSelectElement).value)}
            >
              <option value="same">Same as notes — ${llm.model}</option>
              ${llmEngines.map((engine) => html`<option value=${engine.id}>${engine.label} — ${llmDefaults[engine.id].model}</option>`)}
              <option value="custom">Your own .gguf…</option>
            </select>
            <button class="btn btn--ghost btn--sm" onClick=${() => runTest('live')} disabled=${testing.live}>
              ${testing.live ? 'Testing…' : 'Test'}
            </button>
          </div>
          ${results.live
            ? html`<span class="hint ${results.live.ok ? 'hint--ok' : 'hint--bad'}">${results.live.ok ? '✓ ' : '✕ '}${results.live.message}${results.live.model ? ` (${results.live.model})` : ''} · ${results.live.ms} ms</span>`
            : null}
          <span class="hint">
            Question detection is unchanged — this only picks the model that writes the answer. A cloud model here
            answers in well under a second; a local one keeps everything offline.
          </span>

          ${settings.engines.liveLlm && liveCfg.engine === 'local-llama'
            ? html`<div class="row">
                <label class="field">
                  <span>Local model for live answers</span>
                  <select
                    class="input"
                    value=${liveCfg.customModelPath ? '__custom' : liveCfg.model}
                    onChange=${(e: Event) => {
                      const value = (e.target as HTMLSelectElement).value
                      if (value === '__custom') {
                        void pickLiveModel()
                        return
                      }
                      patchLiveLlm({ model: value, customModelPath: undefined })
                    }}
                  >
                    ${localModels.map(
                      (model) => html`<option value=${model.id} selected=${model.id === liveCfg.model}>
                        ${model.name} · ${TIER_LABEL[model.tier]} · ${formatSize(model.bytes)}${model.present ? '' : ' (not installed)'}
                      </option>`
                    )}
                    ${liveCfg.customModelPath
                      ? html`<option value="__custom" selected>Your file · ${liveCfg.customModelPath.split(/[\\/]/).pop()}</option>`
                      : null}
                  </select>
                </label>
                <label class="field">
                  <span>Another file</span>
                  <button class="btn btn--ghost btn--sm" onClick=${() => void pickLiveModel()}>Choose .gguf…</button>
                </label>
              </div>`
            : null}

          ${settings.engines.liveLlm && liveCfg.engine !== 'local-llama'
            ? html`<div class="row">
                <label class="field">
                  <span>API key</span>
                  <input
                    class="input"
                    type="password"
                    placeholder=${liveCfg.engine === 'ollama' ? 'not needed for a local server' : 'reused from Notes when it is the same provider'}
                    value=${liveCfg.apiKey ?? ''}
                    onInput=${(e: Event) => patchLiveLlm({ apiKey: (e.target as HTMLInputElement).value })}
                  />
                </label>
                <label class="field">
                  <span>Base URL</span>
                  <input
                    class="input"
                    value=${liveCfg.baseUrl ?? ''}
                    onInput=${(e: Event) => patchLiveLlm({ baseUrl: (e.target as HTMLInputElement).value })}
                  />
                </label>
              </div>`
            : null}
        </fieldset>

        <label class="field">
          <span>Who you are</span>
          <textarea
            class="input input--area"
            rows=${3}
            placeholder="Senior backend engineer, 8 years of Go and Postgres, currently leading the payments platform."
            value=${live.persona ?? ''}
            onInput=${(event: Event) => patchLive({ persona: (event.target as HTMLTextAreaElement).value })}
          ></textarea>
          <span class="hint">Role, seniority, the things you always want to mention. Optional but it sharpens every answer.</span>
        </label>

        <label class="field">
          <span>Background, resume or project notes</span>
          <textarea
            class="input input--area"
            rows=${6}
            placeholder="Paste the resume, the job description, or the notes you want answers grounded in."
            value=${live.resumeText ?? ''}
            onInput=${(event: Event) => patchLive({ resumeText: (event.target as HTMLTextAreaElement).value })}
          ></textarea>
          <span class="hint">
            Kept on this device and sent only to the language model you chose. ${(live.resumeText ?? '').length} characters.
          </span>
        </label>

        <div class="row-actions">
          <span class="muted">Answer now: <kbd>${prettyKeys(settings.hotkeys.answerNow ?? 'CommandOrControl+Alt+A')}</kbd></span>
          <button class="btn btn--ghost btn--sm" onClick=${() => openSection('notes')}>Language model →</button>
        </div>
      </div>

      <div class=${'card' + (section === 'transcription' ? ' card--active' : '')} id="sec-transcription">
        <div class="card__head" onClick=${() => openSection('transcription')}>
          <${Icon} name="mic" size=${18} />
          <div>
            <h2>${t('Transcription')}</h2>
            <p class="muted">Turns your microphone and meeting audio into text. Click an engine to use it.</p>
            
          </div>
        </div>
        <div class="choices">
          ${asrEngines.map(
            (engine) => html`<button
              class="choice ${asr.engine === engine.id ? 'choice--active' : ''}"
              onClick=${() => chooseAsr(engine.id)}
            >
              <span class="choice__label"><${Icon} name=${engine.icon} size=${14} /> ${engine.label}</span>
              <span class="choice__hint">${engine.hint}</span>
            </button>`
          )}
        </div>

        ${asr.engine === 'windows-captions'
          ? html`<div class="row">
              <label class="field">
                <span>Speaker label</span>
                <input
                  class="input"
                  placeholder="Meeting"
                  value=${settings.captionSpeaker ?? 'Meeting'}
                  onInput=${(e: Event) => patch({ captionSpeaker: (e.target as HTMLInputElement).value })}
                />
              </label>
              <label class="field">
                <span>Before you record</span>
                <div class="row-actions">
                  <button class="btn btn--ghost btn--sm" onClick=${() => void api?.openLiveCaptions?.()}>Open Windows captions</button>
                  <span class="hint">Windows does the listening; Shelow reads the captions. Pick the language inside the Windows captions window.</span>
                </div>
              </label>
            </div>`
          : null}

        <div class="row" style=${asr.engine === 'windows-captions' ? 'display:none' : ''}>
          <label class="field">
            <span>Model</span>
            ${asr.engine === 'local-whisper'
              ? html`<select
                  class="input"
                  value=${asr.customModelPath ? '__custom' : asr.modelId}
                  onChange=${(e: Event) => {
                    const value = (e.target as HTMLSelectElement).value
                    if (value === '__custom') {
                      void pickModel('asr')
                      return
                    }
                    patchAsr({ modelId: value, customModelPath: undefined })
                  }}
                >
                  ${asrModels.map(
                    (model) => html`<option value=${model.id} selected=${model.id === asr.modelId}>
                      ${model.name} · ${TIER_LABEL[model.tier]} · ${formatSize(model.bytes)}${model.present ? '' : ' (not installed)'}
                    </option>`
                  )}
                  ${asr.customModelPath ? html`<option value="__custom" selected>Your file · ${asr.customModelPath.split(/[\\/]/).pop()}</option>` : null}
                </select>
                <span class="hint">Missing one? Install it below in Local models, or choose a .bin from disk.</span>`
              : html`<input class="input" value=${asr.modelId} onInput=${(e: Event) => patchAsr({ modelId: (e.target as HTMLInputElement).value })} />`}
          </label>
          ${asr.engine === 'windows-captions'
            ? null
            : asr.engine === 'local-whisper'
            ? html`<label class="field">
                <span>Your own model</span>
                <div class="row-actions">
                  <button class="btn btn--ghost btn--sm" onClick=${() => pickModel('asr')}>Choose .bin…</button>
                  ${asr.customModelPath ? html`<button class="btn btn--ghost btn--sm" onClick=${() => patchAsr({ customModelPath: undefined })}>Use bundled</button>` : null}
                </div>
              </label>`
            : html`<label class="field">
                <span>API key</span>
                <input
                  class="input"
                  type="password"
                  placeholder=${asr.engine === 'groq-whisper' ? 'gsk_…' : 'sk-…'}
                  value=${asr.apiKey ?? ''}
                  onInput=${(e: Event) => patchAsr({ apiKey: (e.target as HTMLInputElement).value })}
                />
              </label>`}
        </div>

        <div class="row">
          <label class="field">
            <span>Spoken language</span>
            ${(() => {
              const known = SPOKEN_LANGUAGES.some((item) => item.code === settings.transcriptionLanguage)
              const spoken = known ? settings.transcriptionLanguage : 'auto'
              const model = asrModels.find((m) => m.id === asr.modelId)
              const wrongModel = asr.engine === 'local-whisper' && spoken !== 'en' && model?.language === 'en'
              return html`<select
                  class="input"
                  value=${spoken}
                  onChange=${(e: Event) => {
                    const code = (e.target as HTMLSelectElement).value
                    const next: AppSettings = { ...settings, transcriptionLanguage: code }
                    if (code !== 'en' && asr.engine === 'local-whisper') {
                      const current = asrModels.find((m) => m.id === asr.modelId)
                      if (current?.language === 'en') {
                        const multi =
                          asrModels.find((m) => m.id === 'ggml-base-q5_1.bin' && m.present) ??
                          asrModels.find((m) => m.language === 'multi' && m.present)
                        if (multi) {
                          next.engines = { ...settings.engines, asr: { ...settings.engines.asr, modelId: multi.id } }
                        }
                      }
                    }
                    void save(next)
                  }}
                >
                  ${SPOKEN_LANGUAGES.map(
                    (item) => html`<option value=${item.code} selected=${item.code === spoken}>${item.label}</option>`
                  )}
                </select>
                <span class="hint">
                  ${wrongModel
                    ? 'This model only speaks English. Pick a multilingual model (Whisper base multilingual) or download one in Local models.'
                    : spoken === 'en+es'
                      ? 'Bilingual mode: each chunk is detected between English and Spanish only — anything else is re-transcribed in the closer of the two. Needs a multilingual model.'
                      : spoken === 'auto'
                        ? 'Detects the language on every chunk — use it for meetings that switch between English and Spanish.'
                        : 'One language per recording. Pick Auto for meetings that mix languages.'}
                </span>`
            })()}
          </label>
          <label class="field">
            <span>Names and terms to spell correctly</span>
            <input
              class="input"
              placeholder="e.g. Kubernetes, Sanjay, Q4 roadmap"
              value=${settings.jargon.join(', ')}
              onInput=${(e: Event) => patch({ jargon: (e.target as HTMLInputElement).value.split(',').map((s) => s.trim()).filter(Boolean) })}
            />
          </label>
        </div>

        <label class="switch">
          <input
            type="checkbox"
            checked=${settings.openLiveCaptions !== false}
            onChange=${(e: Event) => patch({ openLiveCaptions: (e.target as HTMLInputElement).checked })}
          />
          <span>Start Windows Live captions for me when a recording begins</span>
        </label>

        <div class="row-actions">
          <button class="btn btn--ghost btn--sm" onClick=${() => runTest('asr')} disabled=${testing.asr}>
            ${testing.asr ? 'Testing…' : 'Test transcription'}
          </button>
          ${results.asr ? html`<span class="hint ${results.asr.ok ? 'hint--ok' : 'hint--bad'}">${results.asr.ok ? '✓ ' : '✕ '}${results.asr.message}${results.asr.model ? ` (${results.asr.model})` : ''}</span>` : null}
        </div>
      </div>

      <div class=${'card' + (section === 'notes' ? ' card--active' : '')} id="sec-notes">
        <div class="card__head" onClick=${() => openSection('notes')}>
          <${Icon} name="sparkle" size=${18} />
          <div>
            <h2>${t('Notes and summaries')}</h2>
            <p class="muted">The model that writes your notes, action items and chat answers. Click an engine to use it.</p>
            
          </div>
        </div>
        <div class="choices choices--wrap">
          ${llmEngines.map(
            (engine) => html`<button
              class="choice ${llm.engine === engine.id ? 'choice--active' : ''}"
              onClick=${() => chooseLlm(engine.id)}
            >
              <span class="choice__label"><${Icon} name=${engine.icon} size=${14} /> ${engine.label}</span>
              <span class="choice__hint">${engine.hint}</span>
            </button>`
          )}
        </div>

        <div class="row">
          <label class="field">
            <span>Model</span>
            ${llm.engine === 'local-llama'
              ? html`<select
                  class="input"
                  value=${llm.customModelPath ? '__custom' : llm.model}
                  onChange=${(e: Event) => {
                    const value = (e.target as HTMLSelectElement).value
                    if (value === '__custom') {
                      void pickModel('llm')
                      return
                    }
                    patchLlm({ model: value, customModelPath: undefined })
                  }}
                >
                  ${localModels.map(
                    (model) => html`<option value=${model.id} selected=${model.id === llm.model}>
                      ${model.name} · ${TIER_LABEL[model.tier]} · ${formatSize(model.bytes)}${model.present ? '' : ' (not installed)'}
                    </option>`
                  )}
                  ${llm.customModelPath ? html`<option value="__custom" selected>Your file · ${llm.customModelPath.split(/[\\/]/).pop()}</option>` : null}
                </select>`
              : html`<input class="input" value=${llm.model} onInput=${(e: Event) => patchLlm({ model: (e.target as HTMLInputElement).value })} />`}
          </label>
          <label class="field">
            <span>${llm.engine === 'local-llama' ? 'Bundled model' : 'Base URL'}</span>
            ${llm.engine === 'local-llama'
              ? html`<input class="input" value=${llm.customModelPath || 'bundled with the app'} readOnly />
                <div class="row-actions">
                  <button class="btn btn--ghost btn--sm" onClick=${() => pickModel('llm')}>Choose .gguf…</button>
                  ${llm.customModelPath ? html`<button class="btn btn--ghost btn--sm" onClick=${() => patchLlm({ customModelPath: undefined })}>Use bundled</button>` : null}
                </div>`
              : html`<input class="input" value=${llm.baseUrl ?? ''} onInput=${(e: Event) => patchLlm({ baseUrl: (e.target as HTMLInputElement).value })} />`}
          </label>
        </div>

        ${llm.engine === 'local-llama'
          ? null
          : html`<div class="row">
              <label class="field">
                <span>API key</span>
                <input
                  class="input"
                  type="password"
                  placeholder=${llm.engine === 'ollama' ? 'not needed for a local server' : 'paste your key'}
                  value=${llm.apiKey ?? ''}
                  onInput=${(e: Event) => patchLlm({ apiKey: (e.target as HTMLInputElement).value })}
                />
              </label>
              <label class="field">
                <span>Summary language</span>
                <input class="input" value=${settings.summaryLanguage} onInput=${(e: Event) => patch({ summaryLanguage: (e.target as HTMLInputElement).value })} />
              </label>
            </div>`}

        <div class="row-actions">
          <button class="btn btn--ghost btn--sm" onClick=${() => runTest('llm')} disabled=${testing.llm}>
            ${testing.llm ? 'Testing…' : 'Test notes engine'}
          </button>
          ${results.llm ? html`<span class="hint ${results.llm.ok ? 'hint--ok' : 'hint--bad'}">${results.llm.ok ? '✓ ' : '✕ '}${results.llm.message} · ${results.llm.ms} ms</span>` : null}
        </div>
      </div>

      <div class=${'card' + (section === 'files' ? ' card--active' : '')} id="sec-files">
        <div class="card__head" onClick=${() => openSection('files')}>
          <${Icon} name="folder" size=${18} />
          <div>
            <h2>${t('Files and storage')}</h2>
            <p class="muted">Exports (Markdown, text, SRT, VTT) are written here.</p>
            
          </div>
        </div>
        <div class="row-actions">
          <input class="input" value=${exportDir} readOnly />
          <button class="btn btn--ghost btn--sm" onClick=${changeExportDir}>Change…</button>
          <button class="btn btn--ghost btn--sm" onClick=${() => api?.openExportDir?.()}>Open</button>
        </div>
        <label class="switch">
          <input type="checkbox" checked=${settings.autoSummarize} onChange=${(e: Event) => patch({ autoSummarize: (e.target as HTMLInputElement).checked })} />
          <span>Draft notes automatically when a recording ends</span>
        </label>
        <label class="switch">
          <input type="checkbox" checked=${settings.liveNotes} onChange=${(e: Event) => patch({ liveNotes: (e.target as HTMLInputElement).checked })} />
          <span>Fill in notes while the meeting is still running</span>
        </label>
        <div class="quitrow">
          <div class="quitrow__copy">
            <strong>Closing Shelow</strong>
            <p class="muted">
              The window's X ends the app, the caption widget and the local model servers. If a copy ever refuses to
              start, force close every instance — then open it again.
            </p>
          </div>
          <div class="row-actions">
            <button class="btn btn--ghost btn--sm" onClick=${() => void api?.quit?.()}>Quit Shelow</button>
            <button
              class="btn btn--ghost btn--sm quitrow__force"
              onClick=${() => {
                const ok = window.confirm('Force close every Shelow process on this PC, including this window?')
                if (ok) void api?.forceQuit?.()
              }}
            >
              Force close all
            </button>
          </div>
        </div>
      </div>

      <div class=${'card' + (section === 'shortcuts' ? ' card--active' : '')} id="sec-shortcuts">
        <div class="card__head" onClick=${() => openSection('shortcuts')}>
          <${Icon} name="key" size=${18} />
          <div>
            <h2>${t('Shortcuts')}</h2>
            <p class="muted">Click a shortcut, then press the keys you want. Works even when Shelow is in the background.</p>
            
          </div>
        </div>
        ${hotkeyLabels.map(
          (item) => html`<div class="keyrow">
            <span class="keyrow__label">${item.label}</span>
            <button
              class="keyrow__key ${capturing === item.id ? 'keyrow__key--capturing' : ''}"
              onClick=${() => setCapturing(item.id)}
              onKeyDown=${(e: KeyboardEvent) => (capturing === item.id ? bindHotkey(item.id, e) : undefined)}
            >
              ${capturing === item.id ? 'Press keys…' : prettyKeys(settings.hotkeys[item.id] ?? '')}
            </button>
          </div>`
        )}
        <div class="row-actions">
          <button class="btn btn--ghost btn--sm" onClick=${applyAllHotkeys}>Re-apply shortcuts</button>
          <button
            class="btn btn--ghost btn--sm"
            onClick=${() =>
              patch({
                hotkeys: {
                  recordToggle: 'CommandOrControl+Alt+R',
                  captionsToggle: 'CommandOrControl+Alt+L',
                  newNote: 'CommandOrControl+Alt+N',
                  search: 'CommandOrControl+Alt+F',
                  chat: 'CommandOrControl+Alt+C',
                  settings: 'CommandOrControl+Alt+,',
                  answerNow: 'CommandOrControl+Alt+A'
                }
              })}
          >
            Reset to defaults
          </button>
        </div>
        <div class="group__title">Windows shortcuts</div>
        ${shortcuts.map(
          (item) => html`<div class="keyrow">
            <span class="keyrow__label">${item.kind === 'desktop' ? 'Desktop' : 'Start Menu'} · Shelow.lnk</span>
            <span class="hint">${item.exists ? 'present' : 'not created'}</span>
            <div class="row-actions">
              <button class="btn btn--ghost btn--sm" onClick=${async () => { await api?.createShortcut?.(item.kind); await updateShortcuts(); toast('Shortcut written', 'success') }}>Create</button>
              <button class="btn btn--ghost btn--sm" onClick=${async () => { await api?.removeShortcut?.(item.kind); await updateShortcuts() }}>Remove</button>
            </div>
          </div>`
        )}
      </div>

      <div class=${'card' + (section === 'widget' ? ' card--active' : '')} id="sec-widget">
        <div class="card__head" onClick=${() => openSection('widget')}>
          <${Icon} name="captions" size=${18} />
          <div>
            <h2>${t('Caption widget')}</h2>
            <p class="muted">The floating window that shows live captions over a call.</p>
          </div>
          
        </div>
        <div class="row-actions">
          <button class="btn btn--ghost btn--sm" onClick=${() => void api?.showCaptions?.()}>Show</button>
          <button class="btn btn--ghost btn--sm" onClick=${() => void api?.hideCaptions?.()}>Hide</button>
          <button class="btn btn--ghost btn--sm" onClick=${() => void api?.toggleCaptions?.()}>=</button>
          <span class="muted">Shortcut: <kbd>${settings.hotkeys.captionsToggle.replace('CommandOrControl', 'Ctrl')}</kbd></span>
        </div>
        <div class="field">
          <label>Transparency</label>
          <input
            type="range"
            min="25"
            max="100"
            step="5"
            value=${Math.round((settings.captionsOpacity ?? 0.72) * 100)}
            onInput=${(event: Event) => {
              const value = Number((event.target as HTMLInputElement).value)
              patch({ captionsOpacity: value / 100 })
            }}
          />
          <span class="muted">${Math.round((settings.captionsOpacity ?? 0.72) * 100)}% opaque — higher hides more of what is behind it.</span>
        </div>
        <div class="field">
          <label>Size</label>
          <div class="row-actions">
            ${(
              [
                ['Small', 520, 230],
                ['Medium', 860, 300],
                ['Large', 1180, 380]
              ] as const
            ).map(
              ([label, width, height]) => html`<button
                class="btn btn--ghost btn--sm"
                onClick=${() => void api?.resizeCaptions?.({ width, height })}
              >
                ${label}
              </button>`
            )}
            <span class="muted">or drag the widget's edge</span>
          </div>
        </div>
        <div class="row-actions row-actions--stack">
          <label class="switch">
            <input
              type="checkbox"
              checked=${settings.captionsAuto !== false}
              onChange=${(event: Event) =>
                patch({ captionsAuto: (event.target as HTMLInputElement).checked })}
            />
            <span>Open the widget automatically when a recording starts</span>
          </label>
          <label class="switch">
            <input
              type="checkbox"
              checked=${settings.captionsAlwaysOnTop !== false}
              onChange=${(event: Event) =>
                patch({ captionsAlwaysOnTop: (event.target as HTMLInputElement).checked })}
            />
            <span>Keep the widget above other windows</span>
          </label>
        </div>
      </div>
      <div class=${'card' + (section === 'capture' ? ' card--active' : '')} id="sec-capture">
        <div class="card__head" onClick=${() => openSection('capture')}>
          <${Icon} name="cpu" size=${18} />
          <div>
            <h2>${t('Audio capture')}</h2>
            <p class="muted">What gets recorded, and how sensitive the voice detector is.</p>
            
          </div>
        </div>
        <div class="row">
          <label class="field" style="flex: 2">
            <span>Microphone</span>
            <select
              class="input"
              value=${settings.microphoneDeviceId ?? ''}
              onChange=${(e: Event) => patch({ microphoneDeviceId: (e.target as HTMLSelectElement).value || undefined })}
            >
              <option value="">Windows default</option>
              ${microphones.map((device) => html`<option value=${device.deviceId}>${device.label}</option>`)}
            </select>
          </label>
          <div class="field" style="flex: 1">
            <span>Check it works</span>
            <div class="row-actions" style="margin: 0">
              <button class="btn btn--ghost btn--sm" disabled=${micBusy} onClick=${() => runMicTest()}>
                ${micBusy ? 'Listening…' : 'Test microphone'}
              </button>
              <span class=${`pill ${micResult?.ok ? 'pill--ok' : micResult ? 'pill--bad' : ''}`}>
                ${micBusy ? '…' : micResult ? (micResult.ok ? 'sound detected' : (micResult.error ?? 'silence')) : 'not tested'}
              </span>
            </div>
            ${micResult && micResult.ok ? html`<div class="hint">Peak ${(micResult.peak * 100).toFixed(0)}% · ${micResult.label}</div>` : null}
            ${micResult && !micResult.ok && !micResult.error ? html`<div class="hint hint--bad">The microphone opened but stayed silent — pick another device or check the Windows input volume.</div>` : null}
          </div>
        </div>        <label class="switch">
          <input type="checkbox" checked=${settings.transcribeSystemAudio} onChange=${(e: Event) => patch({ transcribeSystemAudio: (e.target as HTMLInputElement).checked })} />
          <span>Also capture system audio (other participants)</span>
        </label>
        <label class="switch">
          <input type="checkbox" checked=${settings.noiseSuppression} onChange=${(e: Event) => patch({ noiseSuppression: (e.target as HTMLInputElement).checked })} />
          <span>Noise suppression for the microphone</span>
        </label>
        <label class="switch">
          <input type="checkbox" checked=${settings.livePartials !== false} onChange=${(e: Event) => patch({ livePartials: (e.target as HTMLInputElement).checked })} />
          <span>Show words while someone is still speaking — faster text on cloud engines; on-device models take a little longer to finalise lines</span>
        </label>
        <label class="switch">
          <input type="checkbox" checked=${settings.captionsAuto !== false} onChange=${(e: Event) => patch({ captionsAuto: (e.target as HTMLInputElement).checked })} />
          <span>Open the floating caption window when a recording starts</span>
        </label>
        <div class="row-actions">
          <button class="btn btn--ghost btn--sm" onClick=${() => void api?.showCaptions?.()}>Show captions</button>
          <button class="btn btn--ghost btn--sm" onClick=${() => void api?.hideCaptions?.()}>Hide captions</button>
          <span class="hint">Drag the window to move it, drag its edge to resize, Ctrl + Alt + L to toggle.</span>
        </div>        <div class="row">
        <div class="field">
          <span>Transcript speed</span>
          <div class="choices choices--wrap">
            ${(['instant', 'balanced', 'quality'] as const).map((mode) => html`
              <button
                class=${`choice ${settings.latency === mode ? 'choice--active' : ''}`}
                onClick=${() => patch({ latency: mode })}
              >
                <span class="choice__title">${mode === 'instant' ? 'Instant' : mode === 'balanced' ? 'Balanced' : 'Quality'}</span>
                <span class="choice__hint">${mode === 'instant' ? 'text in ~1.5 s' : mode === 'balanced' ? 'text in ~2.5 s' : 'longest context, slowest'}</span>
              </button>
            `)}
          </div>
          <p class="hint">
            Instant ends a line at every short pause and uses Whisper tiny.en when it is installed, so
            words land about 1.5 s after you speak. Balanced keeps your model — better names, ~2.5 s.
            Windows captions (top of this page) is the fastest of all, around 0.2 s, because Windows
            does the listening.
          </p>
        </div>
          <label class="field">
            <span>Voice detection</span>
            <select class="input" value=${settings.vadSensitivity} onChange=${(e: Event) => patch({ vadSensitivity: (e.target as HTMLSelectElement).value as AppSettings['vadSensitivity'] })}>
              <option value="low">Low — quiet rooms</option>
              <option value="normal">Normal</option>
              <option value="high">High — soft speakers</option>
            </select>
          </label>
          <label class="field">
            <span>Keep notes for</span>
            <select class="input" value=${String(settings.retentionDays ?? '')} onChange=${(e: Event) => { const value = (e.target as HTMLSelectElement).value; patch({ retentionDays: value ? Number(value) : null }) }}>
              <option value="">Forever</option>
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="365">1 year</option>
            </select>
          </label>
        </div>
      </div>

      <div class=${'card' + (section === 'models' ? ' card--active' : '')} id="sec-models">
        <div class="card__head" onClick=${() => openSection('models')}>
          <${Icon} name="download" size=${18} />
          <div>
            <h2>${t('Local models')}</h2>
            <p class="muted">Everything below runs offline. Download once, then keep working without a network.</p>
            
          </div>
        </div>
        <div class="modelgroup">
          <h3 class="modelgroup__title">Transcription <span class="muted">— turns speech into text</span></h3>
          ${asrModels.map((model) => renderModelRow(model))}
        </div>

        <div class="modelgroup">
          <h3 class="modelgroup__title">Notes and summaries <span class="muted">— writes the notes</span></h3>
          ${localModels.map((model) => renderModelRow(model))}
        </div>
      </div>

      <div class=${'card' + (section === 'support' ? ' card--active' : '')} id="sec-support">
        <div class="card__head" onClick=${() => openSection('support')}>
          <${Icon} name="heart" size=${18} />
          <div>
            <h2>${t('Support Shelow')}</h2>
            <p class="muted">${t('Shelow is a one-person project. If it saves you time, you can support development.')}</p>
          </div>
        </div>
        <p class="muted">
          ${t('One-time: the Shelow Supporter Pack (app icons + thank-you) — $5, $7 or $15, no subscription. Monthly memberships are optional: dev updates, early builds, feature votes and credits.')}
        </p>
        <div class="row-actions">
          <a class="btn btn--primary btn--sm" href="https://www.patreon.com/alzahr/posts/shelow-supporter-178531920" target="_blank" rel="noopener noreferrer">
            ${t('One-time — $5')}
          </a>
          <a class="btn btn--ghost btn--sm" href="https://www.patreon.com/alzahr/posts/shelow-supporter-178532009" target="_blank" rel="noopener noreferrer">
            ${t('One-time — $7')}
          </a>
          <a class="btn btn--ghost btn--sm" href="https://www.patreon.com/alzahr/posts/shelow-supporter-178530989" target="_blank" rel="noopener noreferrer">
            ${t('One-time — $15')}
          </a>
          <a class="btn btn--ghost btn--sm" href="https://www.patreon.com/alzahr" target="_blank" rel="noopener noreferrer">
            ${t('Monthly tiers')}
          </a>
        </div>
      </div>

    </div>
  </section>`
}

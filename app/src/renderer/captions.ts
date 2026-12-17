import { useEffect, useRef, useState } from 'preact/hooks'
import type { CaptureState, HotkeyAction, TranscriptSegment } from '@shared/types'
import { api } from './api'
import { t } from './t'
import { html } from './ui/htm'

const FONT_SIZES = [18, 22, 28, 34]
const VISIBLE_LINES = 3
const PRESETS = [
  { label: 'Small', width: 520, height: 230 },
  { label: 'Medium', width: 860, height: 300 },
  { label: 'Large', width: 1180, height: 380 }
]

function readSize(): number {
  const stored = Number(localStorage.getItem('shelow.captions.size'))
  return FONT_SIZES.includes(stored) ? stored : 22
}

/** Widget-local answer card switch; the Settings toggle still controls the whole card. */
function readAnswerOn(): boolean {
  return localStorage.getItem('shelow.captions.answer') !== 'off'
}

function timeOf(segment: TranscriptSegment): string {
  const total = Math.max(0, Math.round(segment.startMs / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

/** Turns a key press into an Electron accelerator, or null while only modifiers are held. */
function acceleratorFor(event: KeyboardEvent): string | null {
  const key = event.key
  if (key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta') return null
  const parts: string[] = []
  if (event.ctrlKey) parts.push('Control')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey) parts.push('Super')
  const named: Record<string, string> = {
    ' ': 'Space',
    Escape: 'Escape',
    Enter: 'Enter',
    Tab: 'Tab',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ',': 'Comma',
    '.': 'Period',
    '-': 'Minus',
    '=': 'Plus',
    '/': 'Slash'
  }
  const main = named[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  return parts.concat(main).join('+')
}

/**
 * The floating caption overlay. Rendered in its own transparent window with
 * `?captions=1`; it only paints the newest transcript lines so it can sit on
 * top of a call without hiding the rest of the screen.
 */
export function Captions() {
  const [lines, setLines] = useState<TranscriptSegment[]>([])
  const [partial, setPartial] = useState<TranscriptSegment | null>(null)
  const [state, setState] = useState<CaptureState | null>(null)
  const [size, setSize] = useState(readSize)
  const [hovered, setHovered] = useState(false)
  const [panel, setPanel] = useState(false)
  const [opacity, setOpacity] = useState(0.72)
  const [onTop, setOnTop] = useState(true)
  const [binding, setBinding] = useState(false)
  const [bindNote, setBindNote] = useState('')
  const [shortcut, setShortcut] = useState('Ctrl+Alt+L')
  const [answer, setAnswer] = useState<{ question: string; text: string; busy: boolean } | null>(null)
  const [answerOn, setAnswerOn] = useState(readAnswerOn)
  const dragRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null)

  useEffect(() => {
    const apply = (style: { opacity: number; alwaysOnTop: boolean }) => {
      setOpacity(style.opacity)
      setOnTop(style.alwaysOnTop)
      document.documentElement.style.setProperty('--cc-alpha', String(style.opacity))
    }
    void api?.captionsStyle?.().then(apply).catch(() => undefined)
    return api?.onCaptionsStyle?.(apply)
  }, [])

  useEffect(() => {
    void api
      .getSettings?.()
      .then((next) => {
        const value = next.hotkeys?.captionsToggle
        if (value) setShortcut(value.replace('CommandOrControl', 'Ctrl').replace(/\+/g, ' + '))
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    let alive = true
    void api.captureState?.().then((next) => {
      if (alive && next) setState(next)
    })
    const offState = api.onCaptureState((next) => {
      setState(next)
      if (!next.active) setPartial(null)
    })
    const offSegment = api.onCaptureSegment((segment) => {
      setLines((current) => {
        const withoutProvisional = segment.replaces
          ? current.filter((row) => row.id !== segment.replaces)
          : current
        return withoutProvisional.concat(segment).slice(-VISIBLE_LINES)
      })
      setPartial((current) => (current && segment.replaces === current.id ? null : current))
    })
    const offPartial = api.onCapturePartial((segment) => setPartial(segment))
    const offAi = api.onAiEvent?.((event) => {
      if (event.type === 'live-start') {
        setAnswer({ question: event.question, text: '', busy: true })
        setAnswerOn(true)
        localStorage.setItem('shelow.captions.answer', 'on')
      } else if (event.type === 'live-token') {
        setAnswer((current) => (current ? { ...current, text: current.text + event.token } : current))
      } else if (event.type === 'live-done') {
        setAnswer((current) => ({ question: current?.question ?? '', text: event.answer, busy: false }))
      } else if (event.type === 'live-error') {
        setAnswer((current) => ({ question: current?.question ?? '', text: event.message, busy: false }))
      } else if (event.type === 'live-cancel') {
        setAnswer(null)
      }
    })
    return () => {
      alive = false
      offState()
      offSegment()
      offPartial()
      offAi?.()
    }
  }, [])

  const toggleAnswer = () => {
    setAnswerOn((current) => {
      const next = !current
      localStorage.setItem('shelow.captions.answer', next ? 'on' : 'off')
      return next
    })
  }

  const bump = (direction: -1 | 1) => {
    const index = Math.max(0, FONT_SIZES.indexOf(size))
    const next = FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, index + direction))]
    setSize(next)
    localStorage.setItem('shelow.captions.size', String(next))
  }

  const resizeTo = (width: number, height: number) => {
    void api.resizeCaptions?.({ width, height }).catch(() => undefined)
  }

  const changeOpacity = (value: number) => {
    setOpacity(value)
    document.documentElement.style.setProperty('--cc-alpha', String(value))
    void api.setCaptionsStyle?.({ opacity: value }).catch(() => undefined)
  }

  const toggleOnTop = () => {
    const next = !onTop
    setOnTop(next)
    void api.setCaptionsStyle?.({ alwaysOnTop: next }).catch(() => undefined)
  }

  const startBind = () => {
    setBinding(true)
    setBindNote('Press the new combination…')
    const listener = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        window.removeEventListener('keydown', listener, true)
        setBinding(false)
        setBindNote('')
        return
      }
      const accelerator = acceleratorFor(event)
      if (!accelerator) return
      window.removeEventListener('keydown', listener, true)
      setBinding(false)
      void saveShortcut(accelerator)
    }
    window.addEventListener('keydown', listener, true)
  }

  const saveShortcut = async (accelerator: string) => {
    try {
      const current = await api.getSettings()
      const hotkeys = { ...current.hotkeys, captionsToggle: accelerator } as Record<HotkeyAction, string>
      const saved = await api.saveSettings({ ...current, hotkeys })
      const results = await api.applyHotkeys?.(hotkeys)
      const failure = Object.values(results ?? {}).find((entry) => !entry.ok)
      if (failure && !failure.ok) {
        setBindNote(`Could not register ${accelerator} — ${failure.error ?? 'another app owns it'}`)
        return
      }
      setShortcut(accelerator.replace('CommandOrControl', 'Ctrl').replace(/\+/g, ' + '))
      setBindNote(`Saved ${accelerator}. ${saved ? '' : ''}`.trim())
      window.setTimeout(() => setBindNote(''), 2600)
    } catch (error) {
      setBindNote((error as Error).message)
    }
  }

  const beginResize = (event: MouseEvent) => {
    event.preventDefault()
    dragRef.current = {
      x: event.screenX,
      y: event.screenY,
      width: window.outerWidth,
      height: window.outerHeight
    }
    const move = (moveEvent: MouseEvent) => {
      const start = dragRef.current
      if (!start) return
      const width = Math.max(320, start.width + (moveEvent.screenX - start.x))
      const height = Math.max(120, start.height + (moveEvent.screenY - start.y))
      resizeTo(width, height)
    }
    const up = () => {
      dragRef.current = null
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const recording = Boolean(state?.active)
  const visible = lines.slice(-VISIBLE_LINES)

  return html`<div
    class=${'cc' + (hovered ? ' cc--hover' : '')}
    onMouseEnter=${() => setHovered(true)}
    onMouseLeave=${() => setHovered(false)}
  >
    <div class="cc__chrome">
      <span class="cc__badge">${recording ? 'CC · live' : 'CC · idle'}</span>
      <span class="cc__spacer"></span>
      <button class="cc__btn cc__btn--accent" title=${t('Answer the last question')} onClick=${() => void api.liveAsk?.()}>
        ⚡
      </button>
      <button
        class=${'cc__btn' + (answerOn ? ' cc__btn--on' : '')}
        title=${answerOn ? t('Hide the answer card') : t('Show the answer card')}
        onClick=${() => toggleAnswer()}
      >
        ${answerOn ? '▾' : '▴'}
      </button>
      <button class="cc__btn" title=${t('Smaller text')} onClick=${() => bump(-1)}>A−</button>
      <button class="cc__btn" title=${t('Larger text')} onClick=${() => bump(1)}>A+</button>
      <button
        class=${'cc__btn' + (panel ? ' cc__btn--on' : '')}
        title=${t('Caption settings')}
        onClick=${() => setPanel(!panel)}
      >
        ⚙
      </button>
      <button class="cc__btn cc__btn--close" title=${t('Hide captions')} onClick=${() => void api.hideCaptions?.()}>✕</button>
    </div>

    ${panel
      ? html`<div class="cc__panel" onMouseDown=${(event: Event) => event.stopPropagation()}>
          <label class="cc__panel-label">${t('Size')}</label>
          <div class="cc__row">
            ${PRESETS.map(
              (preset) => html`<button class="cc__pill" onClick=${() => resizeTo(preset.width, preset.height)}>
                ${preset.label}
              </button>`
            )}
          </div>
          <label class="cc__panel-label">${t('Transparency — {n}% opaque', { n: Math.round(opacity * 100) })}</label>
          <input
            class="cc__slider"
            type="range"
            min="25"
            max="100"
            step="5"
            value=${Math.round(opacity * 100)}
            onInput=${(event: Event) => changeOpacity(Number((event.target as HTMLInputElement).value) / 100)}
          />
          <div class="cc__row">
            <button class=${'cc__pill' + (onTop ? ' cc__pill--on' : '')} onClick=${toggleOnTop}>
              ${onTop ? t('Always on top') + ' ✓' : t('Always on top')}
            </button>
            <button class=${'cc__pill' + (binding ? ' cc__pill--on' : '')} onClick=${startBind}>
              ${binding ? t('Press keys…') : `${t('Shortcut')} ${shortcut}`}
            </button>
          </div>
          ${bindNote ? html`<p class="cc__note">${bindNote}</p>` : null}
        </div>`
      : null}

    ${answer && answerOn
      ? html`<div class=${'cc__answer' + (answer.busy ? ' is-busy' : '')}>
          ${answer.question ? html`<p class="cc__answer-q">${answer.question}</p>` : null}
          <p class="cc__answer-a">
            ${answer.text || t('Thinking…')}
          </p>
        </div>`
      : null}

    <div class="cc__lines" style=${`font-size: ${size}px`}>
      ${visible.length === 0 && !partial
        ? html`<p class="cc__empty">
            ${recording
              ? t('Listening… the first lines appear as soon as someone speaks.')
              : t('Not recording. Start a meeting in Shelow to see live captions here.')}
          </p>`
        : visible.map(
            (segment) => html`<p class="cc__line" key=${segment.id}>
              <span class="cc__who">${segment.speaker ?? 'Speaker'}</span>
              <span class="cc__at">${timeOf(segment)}</span>
              <span class="cc__text">${segment.text}</span>
            </p>`
          )}
      ${partial
        ? html`<p class="cc__line cc__line--partial" key=${partial.id}>
            <span class="cc__who">${partial.speaker ?? 'Speaker'}</span>
            <span class="cc__at">${timeOf(partial)}</span>
            <span class="cc__text">${partial.text}</span>
          </p>`
        : null}
    </div>

    <div class="cc__grip" title=${t('Drag to resize')} onMouseDown=${beginResize}>↘</div>
  </div>`
}


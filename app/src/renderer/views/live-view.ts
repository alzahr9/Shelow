import { useEffect, useRef, useState } from 'preact/hooks'
import type { LiveAnswer, TranscriptSegment } from '@shared/types'
import { api } from '../api'
import { startRecording, stopRecording } from '../recording'
import { store, useStore } from '../state/store'
import { html } from '../ui/htm'
import { Icon } from '../ui/icons'
import { t } from '../t'

function clock(value: number): string {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function seconds(ms?: number): string {
  if (!ms) return ''
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

function Level({ value, tone }: { value: number; tone: 'mic' | 'system' }) {
  const width = Math.max(2, Math.min(100, Math.round(value * 900)))
  return html`<span class=${'live__level live__level--' + tone}>
    <span class="live__level-fill" style=${`width: ${width}%`}></span>
  </span>`
}

/**
 * The Parakeet-style workspace: listen, notice a question, write the answer.
 * Everything on this screen is driven by the same stream the overlay uses.
 */
export function LiveView() {
  const recorder = useStore((s) => s.recorder)
  const capture = useStore((s) => s.capture)
  const segments = useStore((s) => s.liveSegments)
  const partials = useStore((s) => s.livePartials)
  const levels = useStore((s) => s.levels)
  const liveAnswer = useStore((s) => s.liveAnswer)
  const liveBusy = useStore((s) => s.liveBusy)
  const liveError = useStore((s) => s.liveError)
  const settings = useStore((s) => s.settings)
  const liveVersion = useStore((s) => s.liveVersion)
  const selectedNoteId = useStore((s) => s.selectedNoteId)

  const noteId = capture?.noteId ?? selectedNoteId
  const [history, setHistory] = useState<LiveAnswer[]>([])
  const [draft, setDraft] = useState('')
  const scroller = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    void api
      .liveHistory?.(noteId)
      .then((rows) => setHistory(rows ?? []))
      .catch(() => undefined)
  }, [noteId, liveVersion])

  useEffect(() => {
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
  }, [segments.length, partials.length])

  const recording = recorder === 'recording'
  const starting = recorder === 'starting'
  const hotkey = (settings.hotkeys?.answerNow ?? 'CommandOrControl+Alt+A')
    .replace('CommandOrControl', 'Ctrl')
    .replace(/\+/g, ' + ')

  const toggle = () => {
    if (recording) void stopRecording()
    else if (recorder === 'idle') void startRecording()
  }

  const ask = (event?: Event) => {
    event?.preventDefault()
    const question = draft.trim()
    if (!question) return
    setDraft('')
    void api.liveAsk?.(question)
  }

  const answerNow = () => void api.liveAsk?.()
  const openSettings = () => store.set({ view: 'settings' })

  const visible = [...segments, ...partials].slice(-80)

  return html`<section class="live">
    <header class="live__head">
      <div class="live__state">
        <span class=${'live__dot' + (recording ? ' is-live' : '')}></span>
        <div>
          <h1>${t('Live copilot')}</h1>
          <p class="muted">
            ${recording
              ? t('Listening to both sides. An answer appears the moment a question lands.')
              : t('Start a session and Shelow drafts your answers while the other person is still talking.')}
          </p>
        </div>
      </div>

      <div class="live__meters">
        <div class="live__meter" title=${t('Your microphone')}>
          <span class="live__meter-label">${t('You')}</span>
          <${Level} value=${levels.mic} tone="mic" />
        </div>
        <div class="live__meter" title=${t('System audio — the other side')}>
          <span class="live__meter-label">${t('Them')}</span>
          <${Level} value=${levels.system} tone="system" />
        </div>
      </div>

      <div class="live__actions">
        <button class="btn btn--primary" onClick=${toggle} disabled=${starting}>
          <${Icon} name=${recording ? 'stop' : 'mic'} size=${16} />
          ${recording ? t('Stop') : starting ? t('Starting…') : t('Start')}
        </button>
        <button class="btn" onClick=${answerNow} disabled=${!settings.live?.enabled} title=${`${t('Answer now')} · ${hotkey}`}>
          <${Icon} name="bolt" size=${16} /> ${t('Answer now')}
        </button>
        <button class="btn btn--ghost" onClick=${() => void api.showCaptions?.()} title=${t('Show the floating overlay')}>
          <${Icon} name="captions" size=${16} /> ${t('Overlay')}
        </button>
      </div>
    </header>

    ${!settings.live?.enabled
      ? html`<div class="live__banner">
          ${t('Live answers are off.')} <button class="linkbtn" onClick=${openSettings}>${t('Turn them on in Settings → Live copilot')}</button>
        </div>`
      : null}

    <div class="live__grid">
      <div class="live__main">
        <div class=${'live__card live__card--answer' + (liveBusy ? ' is-busy' : '')}>
          <div class="live__card-head">
            <span class="live__label">${t('Question')}${liveAnswer?.source === 'manual' ? ' · ' + t('asked by you') : ''}</span>
            ${liveBusy ? html`<span class="live__pulse">${t('writing…')}</span>` : null}
          </div>
          <p class="live__question">
            ${liveAnswer?.question ??
            (recording ? t('Waiting for the first good question…') : t('Nothing asked yet.'))}
          </p>

          <span class="live__label">${t('Say this')}</span>
          <p class=${'live__say' + (liveAnswer?.answer ? '' : ' is-empty')}>
            ${liveAnswer?.answer ||
            (liveError
              ? liveError
              : liveBusy
                ? t('Thinking…')
                : t('Answers appear here, written to be spoken, not read.'))}
          </p>

          <div class="live__meta">
            ${liveAnswer ? html`<span>${clock(liveAnswer.startedAt)}</span>` : null}
            ${liveBusy ? html`<button class="linkbtn" onClick=${() => void api.liveCancel?.()}>${t('cancel')}</button>` : null}
            ${settings.live?.mode === 'manual'
              ? html`<span class="live__tag">${t('manual mode · press {hotkey} or Answer now', { hotkey })}</span>`
              : html`<span class="live__tag">${t('auto mode · answers trigger themselves')}</span>`}
          </div>
        </div>

        <form class="live__ask" onSubmit=${ask}>
          <input
            class="live__input"
            value=${draft}
            placeholder=${t('Ask anything — Shelow answers from this meeting')}
            onInput=${(event: Event) => setDraft((event.target as HTMLInputElement).value)}
          />
          <button class="btn btn--primary" type="submit" disabled=${!draft.trim()}>
            <${Icon} name="send" size=${16} /> ${t('Answer')}
          </button>
        </form>

        <div class="live__history">
          <div class="live__history-head">
            <span class="live__label">${t('Earlier answers')}</span>
            ${history.length > 0
              ? html`<button
                  class="linkbtn"
                  onClick=${() => {
                    void api.liveClear?.(noteId)
                    setHistory([])
                  }}
                >
                  ${t('clear')}
                </button>`
              : null}
          </div>
          ${history.length === 0
            ? html`<p class="live__empty">${t('Answers are kept with the meeting, so you can review what you said afterwards.')}</p>`
            : history.slice(0, 20).map(
                (item) => html`<article class="live__item" key=${item.id}>
                  <div class="live__item-head">
                    <span class="live__item-q">${item.question}</span>
                    <span class="live__item-time">
                      ${clock(item.createdAt)}${item.latencyMs ? ` · ${seconds(item.latencyMs)}` : ''}
                    </span>
                  </div>
                  <p class="live__item-a">${item.answer}</p>
                </article>`
              )}
        </div>
      </div>

      <aside class="live__side">
        <div class="live__side-head">
          <span class="live__label">${t('Transcript')}</span>
          <span class="live__count">${t('{n} lines', { n: segments.length })}</span>
        </div>
        <div class="live__lines" ref=${scroller}>
          ${visible.length === 0
            ? html`<p class="live__empty">${t('Speech appears here as it is recognised — about a second behind.')}</p>`
            : visible.map(
                (segment: TranscriptSegment) => html`<p
                  class=${'live__line' + (segment.isFinal === false ? ' is-partial' : '')}
                  key=${segment.id}
                >
                  <span class="live__who">${segment.speaker === 'You' ? t('You') : segment.speaker === 'Them' ? t('Them') : segment.speaker ?? t('Speaker')}</span>
                  <span class="live__text">${segment.text}</span>
                </p>`
              )}
        </div>
      </aside>
    </div>
  </section>`
}

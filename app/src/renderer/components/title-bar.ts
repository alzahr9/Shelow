import { useEffect, useState } from 'preact/hooks'
import { html } from '../ui/htm'
import { Icon } from '../ui/icons'
import { api } from '../api'
import { useStore } from '../state/store'
import { t } from '../t'

export function TitleBar() {
  const [maximized, setMaximized] = useState(false)
  const view = useStore((s) => s.view)
  const recorder = useStore((s) => s.recorder)
  // Subscribed so a language change repaints the crumb and window buttons.
  useStore((s) => s.settings.uiLanguage)

  useEffect(() => {
    let dispose: (() => void) | undefined
    void api?.isMaximized?.().then(setMaximized)
    dispose = api?.onMaximizedChange?.(setMaximized)
    return () => dispose?.()
  }, [])

  const title =
    view === 'live'
      ? t('Live')
      : view === 'notes'
        ? t('Notes')
        : view === 'notepad'
          ? t('Notepad')
          : view === 'chat'
            ? t('Chat')
            : view === 'recipes'
              ? t('Recipes')
              : t('Settings')

  return html`<header class="titlebar">
    <div class="titlebar__brand">
      <img class="titlebar__mark" src="/assets/shelow-mark.png" alt="" aria-hidden="true" />
      <span class="titlebar__name">Shelow</span>
      <span class="titlebar__by">by Alzahr</span>
      <span class="titlebar__crumb">${title}</span>
      ${recorder === 'recording'
        ? html`<span class="badge badge--live"><span class="dot"></span>${t('Recording')}</span>`
        : null}
    </div>
    <div class="titlebar__drag"></div>
    <div class="titlebar__controls">
      <button class="winbtn" title=${t('Minimize')} onClick=${() => api?.minimize?.()}>
        <${Icon} name="minimize" size=${14} />
      </button>
      <button
        class="winbtn"
        title=${t(maximized ? 'Restore' : 'Maximize')}
        onClick=${() => api?.toggleMaximize?.()}
      >
        <${Icon} name=${maximized ? 'restore' : 'maximize'} size=${13} />
      </button>
      <button class="winbtn winbtn--close" title=${t('Close')} onClick=${() => api?.close?.()}>
        <${Icon} name="close" size=${14} />
      </button>
    </div>
  </header>`
}

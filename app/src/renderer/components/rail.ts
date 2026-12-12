import { html } from '../ui/htm'
import { Icon, type IconName } from '../ui/icons'
import { store, useStore, type View } from '../state/store'
import { normaliseLang } from '../i18n'
import { t } from '../t'

const items: { view: View; icon: IconName; label: string }[] = [
  { view: 'live', icon: 'bolt', label: 'Live' },
  { view: 'notes', icon: 'note', label: 'Notes' },
  { view: 'notepad', icon: 'notepaper', label: 'Notepad' },
  { view: 'chat', icon: 'chat', label: 'Chat' },
  { view: 'recipes', icon: 'recipe', label: 'Recipes' }
]

export function Rail() {
  const view = useStore((s) => s.view)
  const engineStatus = useStore((s) => s.engineStatus)
  // Subscribed so a language change repaints the labels.
  useStore((s) => s.settings.uiLanguage)

  return html`<nav class="rail" aria-label="Primary">
    <div class="rail__top">
      ${items.map(
        (item) => html`<button
          key=${item.view}
          class=${'rail__btn' + (view === item.view ? ' is-active' : '')}
          title=${t(item.label)}
          aria-current=${view === item.view ? 'page' : undefined}
          onClick=${() => store.set({ view: item.view })}
        >
          <${Icon} name=${item.icon} size=${20} />
          <span class="rail__label">${t(item.label)}</span>
        </button>`
      )}
    </div>
    <div class="rail__bottom">
      <button
        class="rail__engine"
        title=${`Transcription: ${engineStatus.asr}\nNotes: ${engineStatus.llm}`}
        onClick=${() => store.set({ view: 'settings' })}
      >
        <${Icon} name="cpu" size=${16} />
      </button>
      <button
        class=${'rail__btn' + (view === 'settings' ? ' is-active' : '')}
        title=${t('Settings')}
        onClick=${() => store.set({ view: 'settings' })}
      >
        <${Icon} name="settings" size=${20} />
        <span class="rail__label">${t('Settings')}</span>
      </button>
    </div>
  </nav>`
}

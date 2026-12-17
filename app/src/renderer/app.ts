import type { ComponentChildren } from 'preact'
import { html } from './ui/htm'
import { TitleBar } from './components/title-bar'
import { Rail } from './components/rail'
import { LiveView } from './views/live-view'
import { NotesView } from './views/notes-view'
import { NotepadView } from './views/notepad-view'
import { ChatView } from './views/chat-view'
import { RecipesView } from './views/recipes-view'
import { SettingsView } from './views/settings-view'
import { dismissToast, useStore } from './state/store'

export function App() {
  const view = useStore((s) => s.view)
  const toast = useStore((s) => s.toast)

  const views: Record<string, ComponentChildren> = {
    live: html`<${LiveView} />`,
    notes: html`<${NotesView} />`,
    notepad: html`<${NotepadView} />`,
    chat: html`<${ChatView} />`,
    recipes: html`<${RecipesView} />`,
    settings: html`<${SettingsView} />`
  }

  return html`<div class="shell">
    <${TitleBar} />
    <div class="shell__body">
      <${Rail} />
      <main class="workspace">${views[view]}</main>
    </div>
    ${toast
      ? html`<div
          class=${'toast toast--' + toast.tone}
          role="status"
          title="Click to dismiss"
          onClick=${dismissToast}
        >
          <span class="toast__dot"></span>
          <span class="toast__text">${toast.text}</span>
          <button
            class="toast__close"
            aria-label="Dismiss"
            onClick=${(event: MouseEvent) => {
              event.stopPropagation()
              dismissToast()
            }}
          >
            ×
          </button>
        </div>`
      : null}
  </div>`
}

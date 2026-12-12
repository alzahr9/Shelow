import { useState } from 'preact/hooks'
import { html } from '../ui/htm'
import { Icon } from '../ui/icons'
import { api } from '../api'
import { store, toast, useStore } from '../state/store'
import { reportError } from '../ui/errors'
import { formatDateTime } from '../ui/format'

interface RecipeCard {
  name: string
  description: string
  icon: 'sparkle' | 'check' | 'users' | 'calendar'
  template: string
}

/** Built-in recipes: the four most requested meeting summary formats. */
const recipes: RecipeCard[] = [
  {
    name: 'Meeting notes',
    description: 'Summary, key decisions, and owners — the default notes view.',
    icon: 'sparkle',
    template: `Write notes for this meeting with these sections:
## Summary
Three to six sentences of what mattered.
## Decisions
Bullet list of decisions actually made.
## Action items
Checkbox list, each with the owner and a due date when one was mentioned.
## Open questions
Anything left unresolved.`
  },
  {
    name: 'Action items',
    description: 'Every commitment made in the call, with who owns it.',
    icon: 'check',
    template: `Extract every commitment from this meeting. Output a markdown task list where each line is
"- [ ] Owner — the task (due date if mentioned)". Then add one line per item under "### Why it matters"
only when the transcript says why. Skip anything that was not actually promised.`
  },
  {
    name: 'Follow-up email',
    description: 'A ready-to-send recap addressed to the attendees.',
    icon: 'users',
    template: `Draft a short follow-up email to the attendees. Include a one-line thank you, the decisions that
were made, a bullet list of next steps with owners, and any dates that were agreed. Plain text only, no subject
line, no markdown headers.`
  },
  {
    name: 'Interview debrief',
    description: 'Signals, gaps, and a recommendation against your scorecard.',
    icon: 'calendar',
    template: `Act as an interviewer writing a debrief. Output:
## Signals
Evidence from the candidate's own words, quoted briefly.
## Gaps
What was not answered or was answered weakly.
## Recommendation
Hire / lean hire / lean no / no hire, with one paragraph of reasoning.`
  }
]

export function RecipesView() {
  const notes = useStore((state) => state.notes)
  const selectedNoteId = useStore((state) => state.selectedNoteId)
  const [running, setRunning] = useState<string | null>(null)
  const note = notes.find((candidate) => candidate.id === selectedNoteId) ?? notes[0] ?? null

  async function run(recipe: RecipeCard) {
    if (!note || running) return
    setRunning(recipe.name)
    try {
      await api.runRecipe(note.id, recipe.name, recipe.template)
      const fresh = await api.listNotes()
      store.set({ notes: fresh })
      toast(`${recipe.name} saved as a new note`, 'success')
    } catch (error) {
      toast(reportError('recipe', error, store.get().settings.engines.llm.engine), 'error')
    } finally {
      setRunning(null)
    }
  }

  return html`<div class="recipes">
    <div class="recipes__inner">
      <header class="settings__head">
        <h1>Recipes</h1>
        <p class="muted">
          Saved prompts that reshape a meeting into something else. Recipes run on the model selected in Settings
          and never leave your machine with local engines.
        </p>
        <p class="muted small">
          ${note
            ? html`Running against <strong>${note.title || 'Untitled'}</strong> · ${formatDateTime(note.startedAt ?? note.createdAt)}`
            : html`Record a meeting first — recipes need a transcript to work from.`}
        </p>
      </header>
      <div class="recipeGrid">
        ${recipes.map(
          (recipe) => html`<article class="recipeCard" key=${recipe.name}>
            <div class="recipeCard__icon"><${Icon} name=${recipe.icon} size=${18} /></div>
            <h3>${recipe.name}</h3>
            <p class="muted small">${recipe.description}</p>
            <div class="recipeCard__footer">
              <span class="badge">Built-in</span>
              <button
                class="btn btn--ghost btn--sm"
                disabled=${!note || running !== null}
                onClick=${() => void run(recipe)}
              >
                ${running === recipe.name ? 'Running…' : 'Run'}
              </button>
            </div>
          </article>`
        )}
        <article class="recipeCard recipeCard--new">
          <div class="recipeCard__icon"><${Icon} name="plus" size=${18} /></div>
          <h3>New recipe</h3>
          <p class="muted small">Custom recipes are coming next — for now the built-ins cover the usual jobs.</p>
        </article>
      </div>
    </div>
  </div>`
}

import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { BrowserWindow } from 'electron'
import { DEMO_NOTES } from './demo-data'
import type { Store } from './db'

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Seeds a handful of realistic notes so the UI has something to render. */
export function seedDemoData(store: Store): string[] {
  if (store.listNotes().length > 0) return store.listNotes().map((note) => note.id)

  const ids: string[] = []
  for (const demo of DEMO_NOTES) {
    const started = new Date()
    started.setDate(started.getDate() + demo.note.dayOffset)
    started.setHours(demo.note.hour, 0, 0, 0)
    const createdAt = started.getTime()

    const note = store.createNote({
      ...demo.note,
      createdAt,
      startedAt: createdAt,
      endedAt: createdAt + (demo.segments.at(-1)?.endMs ?? 0) + 1000
    })
    ids.push(note.id)
    for (const segment of demo.segments) {
      store.appendSegment(note.id, { ...segment, id: crypto.randomUUID() })
    }
  }
  return ids
}

interface ProbeStep {
  name: string
  script: string
  waitMs?: number
}

interface ProbeResult {
  name: string
  screenshot: string
  metrics: Record<string, unknown>
}

/**
 * Drives the real window through its main surfaces and captures a screenshot of
 * each one. Used to visually verify the shell after each UI change.
 */
export async function runProbe(win: BrowserWindow, store: Store, outDir: string): Promise<void> {
  fs.mkdirSync(outDir, { recursive: true })
  const noteIds = seedDemoData(store)
  const primary = noteIds[0]

  const drive = (script: string): Promise<unknown> => win.webContents.executeJavaScript(script, true)

  const steps: ProbeStep[] = [
    {
      name: '01-notes-list',
      script: `window.__shelow.store.set({ view: 'notes', selectedNoteId: null }); true`,
      waitMs: 600
    },
    {
      name: '02-note-summary',
      script: `window.__shelow.store.set({ view: 'notes', selectedNoteId: ${JSON.stringify(primary)} }); true`,
      waitMs: 700
    },
    {
      name: '03-note-transcript',
      script: `(() => {
        const tabs = [...document.querySelectorAll('.tab')];
        const transcript = tabs.find((t) => /transcript/i.test(t.textContent || ''));
        transcript?.click();
        return Boolean(transcript);
      })()`,
      waitMs: 700
    },
    {
      name: '04-translate-chips',
      script: `(() => {
        const tabs = [...document.querySelectorAll('.tab')];
        tabs.find((t) => /transcript/i.test(t.textContent || ''))?.click();
        const chips = [...document.querySelectorAll('.chip')].map((c) => c.textContent);
        return chips.length > 0 ? chips : 'none';
      })()`,
      waitMs: 900
    },
    {
      name: '05-translated',
      script: `(() => {
        const chip = [...document.querySelectorAll('.chip')].find((c) => /espa/i.test(c.textContent || ''));
        chip?.click();
        return Boolean(chip);
      })()`,
      waitMs: 1200
    },
    {
      name: '04-chat',
      script: `window.__shelow.store.set({ view: 'chat' }); true`,
      waitMs: 600
    },
    {
      name: '05-recipes',
      script: `window.__shelow.store.set({ view: 'recipes' }); true`,
      waitMs: 600
    },
    {
      name: '05b-notepad',
      script: `(async () => {
        const existing = await window.api.listPads();
        if (existing.length === 0) {
          await window.api.createPad({
            title: 'Call recap — Acme pilot',
            body: 'Pricing question from Dana: per-seat or flat workspace fee? Follow up Thursday with the security questionnaire and a trial date. Scratch: they care most about offline capture and speaker names.'
          });
        }
        window.__shelow.store.set({ view: 'notepad' });
        return true;
      })()`,
      waitMs: 1200
    },
    {
      name: '06-settings',
      script: `window.__shelow.store.set({ view: 'settings' }); true`,
      waitMs: 600
    },
    {
      name: '07-toast',
      script: `window.__shelow.store.set({ view: 'notes', toast: { id: 1, tone: 'error', text: 'Groq is rate limited right now — the app is retrying on its own.' } }); true`,
      waitMs: 500
    },
    {
      name: '07a-widget-settings',
      script: `(() => {
        window.__shelow.store.set({ view: 'settings' });
        setTimeout(() => {
          const chip = [...document.querySelectorAll('.setnav__item')].find((c) => /widget/i.test(c.textContent || ''));
          chip?.click();
        }, 700);
        return true;
      })()`,
      waitMs: 1600
    },
    {
      name: '07c-models',
      script: `(() => {
        window.__shelow.store.set({ view: 'settings' });
        setTimeout(() => {
          const item = [...document.querySelectorAll('.setnav__item')].find((c) => /models/i.test(c.textContent || ''));
          item?.click();
        }, 700);
        return true;
      })()`,
      waitMs: 1800
    },
    {
      name: '07b-settings-shortcuts',
      script: `(() => {
        const scroller = document.querySelector('.settings');
        if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollHeight * 0.42);
        return true;
      })()`,
      waitMs: 500
    },
    {
      name: '09-transcript-bottom',
      script: `(async () => {
        const notes = window.__shelow.store.get().notes;
        let best = null;
        let bestLen = 0;
        for (const note of notes) {
          const rows = await window.api.listTranscript(note.id);
          if (rows.length > bestLen) { bestLen = rows.length; best = note.id; }
        }
        window.__shelow.store.set({ view: 'notes', selectedNoteId: best });
        await new Promise((resolve) => setTimeout(resolve, 400));
        const tabs = [...document.querySelectorAll('.tab')];
        const transcript = tabs.find((t) => /transcript/i.test(t.textContent || ''));
        transcript?.click();
        return bestLen;
      })()`,
      waitMs: 900
    },
    {
      name: '10-transcript-scrolled-up',
      script: `(() => {
        const body = document.querySelector('.detail__body');
        if (!body) return false;
        body.scrollTop = 0;
        body.dispatchEvent(new Event('scroll'));
        return true;
      })()`,
      waitMs: 500
    },    {
      name: '08-settings-bottom',
      script: `(() => {
        const scroller = document.querySelector('.settings');
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
        return true;
      })()`,
      waitMs: 500
    }
  ]

  const results: ProbeResult[] = []
  for (const step of steps) {
    await drive(step.script)
    await wait(step.waitMs ?? 500)
    const metrics = (await drive(`(() => {
      const root = document.getElementById('root');
      return {
        htmlLength: root ? root.innerHTML.length : 0,
        railButtons: document.querySelectorAll('.rail-button').length,
        noteRows: document.querySelectorAll('.note-row').length,
        tabs: document.querySelectorAll('.tab').length,
        cards: document.querySelectorAll('.card').length,
        scrollTop: (() => { const body = document.querySelector('.detail__body'); return body ? Math.round(body.scrollTop) : null })(),
        scrollMax: (() => { const body = document.querySelector('.detail__body'); return body ? Math.round(body.scrollHeight - body.clientHeight) : null })(),
        jumpPill: Boolean(document.querySelector('.jump-latest')),
        partialRows: document.querySelectorAll('.segment--partial').length,
        bodyText: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 240)
      };
    })()`)) as Record<string, unknown>

    const image = await win.webContents.capturePage()
    const file = path.join(outDir, `${step.name}.png`)
    fs.writeFileSync(file, image.toPNG())
    results.push({ name: step.name, screenshot: file, metrics })
  }

  const report = { capturedAt: new Date().toISOString(), noteCount: store.listNotes().length, results }
  const reportPath = path.join(outDir, 'probe.json')
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2))
  console.log(`[probe] wrote ${results.length} screenshots to ${outDir}`)
  console.log(`[probe] ${JSON.stringify(report.results.map((r) => ({ name: r.name, ...r.metrics })))}`)

  await wait(150)
  app.quit()
}

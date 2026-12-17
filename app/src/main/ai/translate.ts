/**
 * Translation of a finished note into another language.
 *
 * Runs on whichever engine is configured for notes (local model or a hosted
 * API key), so a translation is exactly as private as summarisation is. Work is
 * batched by line so a long meeting does not need one huge prompt, and every
 * batch is written as it lands so a failure keeps the lines already translated.
 */

import type { AiService } from './service'

export type TranslateLang = 'en' | 'es'

const LABELS: Record<TranslateLang, string> = { en: 'English', es: 'Spanish' }
const BATCH = 20

export interface TranslateResult {
  lang: TranslateLang
  noteId: string
  lines: number
  summary: boolean
}

export async function translateNote(
  ai: AiService,
  noteId: string,
  lang: TranslateLang,
  onProgress: (done: number, total: number) => void
): Promise<TranslateResult> {
  const note = ai.getNote(noteId)
  if (!note) throw new Error('note not found')

  const segments = ai.listSegments(noteId)
  const target = LABELS[lang] ?? 'English'

  // Notes first: it is what the user reads, and it is a single request.
  let summaryDone = false
  if (note.summary.trim()) {
    const translated = await ai.complete(
      [
        {
          role: 'system',
          content:
            `You translate meeting notes into ${target}. Keep the markdown structure, headings, ` +
            'bullet characters and checkbox markers exactly as they are. Translate only the words. ' +
            'Return the translated note and nothing else.'
        },
        { role: 'user', content: note.summary }
      ],
      { maxTokens: 1200, temperature: 0 }
    )
    const clean = translated.trim()
    if (clean) {
      ai.getStore().saveNoteTranslation(noteId, lang, clean)
      summaryDone = true
    }
  }

  if (segments.length === 0) return { lang, noteId, lines: 0, summary: summaryDone }

  let done = 0
  for (let start = 0; start < segments.length; start += BATCH) {
    const batch = segments.slice(start, start + BATCH)
    const numbered = batch.map((segment, index) => `${index + 1}. ${segment.text}`).join('\n')
    const reply = await ai.complete(
      [
        {
          role: 'system',
          content:
            `Translate every numbered line into ${target}. Reply with exactly ${batch.length} lines, ` +
            'one per input line, in the same order, without numbers or commentary. ' +
            'Keep names, product names and numbers unchanged.'
        },
        { role: 'user', content: numbered }
      ],
      { maxTokens: 1600, temperature: 0 }
    )
    const lines = reply
      .split('\n')
      .map((line) => line.replace(/^\s*\d+[.)]\s*/, '').trim())
      .filter((line, index, all) => line.length > 0 || all.length > batch.length)

    ai.getStore().saveSegmentTranslations(
      batch.map((segment, index) => ({
        segmentId: segment.id,
        lang,
        text: lines[index] ?? segment.text
      }))
    )
    done += batch.length
    onProgress(done, segments.length)
  }

  return { lang, noteId, lines: done, summary: summaryDone }
}

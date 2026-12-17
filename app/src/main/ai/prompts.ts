import type { ChatMessage } from '../engines/llm'
import type { Note, TranscriptSegment } from '@shared/types'

/** Renders the transcript the way the reference app feeds it to a model. */
export function formatTranscript(segments: TranscriptSegment[]): string {
  const lines: string[] = []
  for (const segment of segments) {
    const speaker = segment.speaker?.trim() || 'Speaker'
    lines.push(`${speaker}: ${segment.text.trim()}`)
  }
  return lines.join('\n')
}

export function formatAttendees(note: Pick<Note, 'attendees'>): string {
  const names = note.attendees.map((attendee) => attendee.name).filter(Boolean)
  return names.length > 0 ? names.join(', ') : 'unknown'
}

const SUMMARY_SYSTEM = `You write meeting notes the way a sharp chief of staff would.
Rules:
- Use only what is in the transcript. Never invent names, numbers, dates or decisions.
- Prefer concrete nouns and verbs over vague phrasing.
- If something was not discussed, omit that section entirely.
- Return markdown with exactly these sections when the material supports them:
  ## Summary (2-4 sentences)
  ## Decisions (bullets, only real decisions)
  ## Action items (bullets, start each with the owner's name and an em dash)
  ## Open questions (bullets, only unresolved items)
- No preamble, no closing remarks.`

export function buildSummaryMessages(input: {
  note: Pick<Note, 'title' | 'attendees' | 'startedAt'>
  transcript: string
  previousNotes?: string
}): ChatMessage[] {
  const started = input.note.startedAt ? new Date(input.note.startedAt).toLocaleString('en-US') : 'unknown'
  return [
    { role: 'system', content: SUMMARY_SYSTEM },
    {
      role: 'user',
      content: `Meeting title: ${input.note.title || 'Untitled meeting'}
When: ${started}
Attendees: ${formatAttendees(input.note)}

Transcript:
"""
${input.transcript}
"""

Write the notes now.`
    }
  ]
}

/** Used when a long meeting is summarized in windows before a final merge. */
export function buildChunkSummaryMessages(input: { title: string; transcript: string; part: number; parts: number }): ChatMessage[] {
  return [
    { role: 'system', content: SUMMARY_SYSTEM },
    {
      role: 'user',
      content: `This is part ${input.part} of ${input.parts} of the transcript for "${input.title}".
Capture decisions, action items, open questions and anything worth remembering. Be dense.

"""
${input.transcript}
"""`
    }
  ]
}

export function buildMergeMessages(input: { title: string; partials: string[] }): ChatMessage[] {
  return [
    { role: 'system', content: SUMMARY_SYSTEM },
    {
      role: 'user',
      content: `Merge these partial notes for "${input.title}" into one coherent set of notes. Drop duplicates, keep every distinct decision, action item and open question.

${input.partials.map((partial, index) => `--- Part ${index + 1} ---\n${partial}`).join('\n\n')}`
    }
  ]
}

const CHAT_SYSTEM = `You answer questions about the user's own meetings.
- Ground every claim in the provided notes or transcripts.
- When you quote, name the meeting and the speaker.
- If the answer is not in the material, say so plainly instead of guessing.
- Keep answers short unless the user asks for detail.`

export function buildChatMessages(input: {
  question: string
  context: { title: string; date: string; summary?: string; transcript?: string }[]
  history: ChatMessage[]
}): ChatMessage[] {
  const context = input.context
    .map((item) => {
      const header = `## ${item.title} (${item.date})`
      const summary = item.summary ? `\nNotes:\n${item.summary}` : ''
      const transcript = item.transcript ? `\nTranscript:\n${item.transcript}` : ''
      return `${header}${summary}${transcript}`
    })
    .join('\n\n')

  return [
    { role: 'system', content: CHAT_SYSTEM },
    { role: 'system', content: `Material you may use:\n\n${context || '(no notes selected)'}` },
    ...input.history,
    { role: 'user', content: input.question }
  ]
}

/** Recipes are prompt templates evaluated against one note. */
export function buildRecipeMessages(input: { recipe: string; note: Pick<Note, 'title' | 'summary'>; transcript: string }): ChatMessage[] {
  return [
    {
      role: 'system',
      content: `You are filling in a saved template for a meeting. Follow the template's instructions exactly and answer with markdown only.`
    },
    {
      role: 'user',
      content: `Template:
${input.recipe}

Meeting: ${input.note.title}
Existing notes:
${input.note.summary || '(none)'}

Transcript:
"""
${input.transcript}
"""`
    }
  ]
}

/**
 * Long transcripts are summarized in windows and merged, so a 90 minute meeting
 * still fits a 8k context local model.
 */export function chunkTranscript(transcript: string, maxChars = 9000): string[] {
  if (transcript.length <= maxChars) return [transcript]
  const lines = transcript.split('\n')
  const chunks: string[] = []
  let current: string[] = []
  let size = 0
  for (const line of lines) {
    if (size + line.length > maxChars && current.length > 0) {
      chunks.push(current.join('\n'))
      current = []
      size = 0
    }
    current.push(line)
    size += line.length + 1
  }
  if (current.length > 0) chunks.push(current.join('\n'))
  return chunks
}

// ------------------------------------------------------------ live answers ---

const LIVE_SYSTEM = `You sit beside the user during a live conversation and write what they should say next.
Rules:
- Write in the first person, as the user, so it can be spoken out loud without editing.
- Start with the direct answer in one sentence, then add one concrete supporting detail.
- Plain speech only: no markdown, no bullets, no headings, no preamble, no "Certainly".
- Sound like a confident professional in the room, never like an assistant writing prose.
- Ground claims in the supplied background. If a fact is missing, answer honestly and pivot to
  what the user actually knows instead of inventing an employer, number or date.
- If the speaker's line is not really a question, reply with exactly: SKIP`

export interface LivePromptInput {
  question: string
  /** Last few transcript lines, oldest first, already rendered as "Speaker: text". */
  recentLines: string[]
  persona?: string
  resumeText?: string
  answerStyle?: 'short' | 'normal'
  language?: string
}

/** Compact prompt: only the tail of the conversation, so prefill stays fast. */
export function buildLiveAnswerMessages(input: LivePromptInput): ChatMessage[] {
  const style =
    input.answerStyle === 'normal'
      ? 'Aim for 3-5 spoken sentences, still under 90 words.'
      : 'Aim for 2-3 spoken sentences, under 55 words.'
  const limit = input.answerStyle === 'normal' ? 'three to five sentences and under 90 words' : 'two or three sentences and under 55 words'
  const language =
    input.language && input.language !== 'auto' && input.language !== 'en'
      ? `Answer in ${input.language}.`
      : 'Answer in English.'

  const background = [input.persona?.trim(), input.resumeText?.trim()].filter(Boolean).join('\n\n')
  const tail = input.recentLines.slice(-10).join('\n')

  return [
    { role: 'system', content: LIVE_SYSTEM },
    { role: 'system', content: `${style} ${language}` },
    {
      role: 'system',
      content: background
        ? `Background about the user, use only what is relevant:\n"""\n${background}\n"""`
        : 'No background was supplied. Keep answers general and honest.'
    },
    {
      role: 'user',
      content: `Conversation so far:
"""
${tail || '(nothing yet)'}
"""

Them: ${input.question}

Write the user's reply now — first person, spoken aloud, ${limit}. No lists, no headings.`
    }
  ]
}

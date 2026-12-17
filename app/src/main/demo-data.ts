import type { Attendee, Note, TranscriptSegment } from '@shared/types'

export interface DemoNote {
  note: Omit<Note, 'id' | 'createdAt' | 'updatedAt'> & { dayOffset: number; hour: number }
  segments: Omit<TranscriptSegment, 'id'>[]
}

const attendee = (name: string, email: string, extra: Partial<Attendee> = {}): Attendee => ({
  name,
  email,
  isSelf: false,
  ...extra
})

export const DEMO_NOTES: DemoNote[] = [
  {
    note: {
      title: 'Weekly product sync',
      dayOffset: 0,
      hour: 9,
      source: 'meeting',
      attendees: [
        attendee('Maya Chen', 'maya@acme.dev', { role: 'organizer' }),
        attendee('Diego Alvarez', 'diego@acme.dev'),
        attendee('Sam Patel', 'sam@acme.dev'),
        attendee('You', 'you@acme.dev', { isSelf: true })
      ],
      summary: `## Summary
The team aligned on shipping the offline transcription beta to 50 design partners on **Friday**, with a hard cut-off on new scope. Diego flagged that the Windows loopback capture still drops the first ~300 ms of system audio, and Sam needs one more day for the model download resume logic.

## Decisions
- Ship **offline beta** Friday to 50 design partners, invite-only.
- **No new scope** after Wednesday 18:00.
- Keep cloud transcription as the default for free accounts; offline is opt-in.

## Action items
- [ ] **Diego** — fix the 300 ms loopback warm-up gap (due Wed)
- [ ] **Sam** — resume logic for interrupted model downloads (due Tue)
- [ ] **Maya** — draft the beta announcement + partner list (due Thu)
- [ ] **You** — review onboarding copy for the offline path (due Wed)

## Open questions
- Do we gate offline models behind a paid tier, or keep it free during beta?
- Who owns the crash reports coming from the beta cohort?`,
      privateNotes: `Maya hinted that leadership wants a pricing page by end of month.
Ask about the retention policy for uploaded audio.`,
      publicNotes: '',
      tags: ['product', 'beta'],
      isLive: false
    },
    segments: [
      { startMs: 0, endMs: 6200, speaker: 'Maya Chen', text: 'Okay, let us start. The main thing today is the offline beta. We told the design partners Friday, so I want to confirm we can still hold that.', isFinal: true },
      { startMs: 6200, endMs: 14800, speaker: 'Diego Alvarez', text: 'The one blocker I have is the Windows loopback capture. We lose roughly the first three hundred milliseconds when system audio starts, so the first word of a call gets clipped.', isFinal: true },
      { startMs: 14800, endMs: 21500, speaker: 'Sam Patel', text: 'That matches what I saw in the logs. I can also add resume support for interrupted model downloads — right now if a user closes the app mid-download they start over from zero.', isFinal: true },
      { startMs: 21500, endMs: 30200, speaker: 'Maya Chen', text: 'How long do you need for each of those?', isFinal: true },
      { startMs: 30200, endMs: 38900, speaker: 'Sam Patel', text: 'Resume logic is small, maybe a day. The loopback fix is the risky one.', isFinal: true },
      { startMs: 38900, endMs: 47100, speaker: 'Diego Alvarez', text: 'I think it is a warm-up ordering problem, not the capture itself. If I pre-roll the audio context before opening the stream I should recover most of it. Call it two days with buffer.', isFinal: true },
      { startMs: 47100, endMs: 55400, speaker: 'Maya Chen', text: 'Then we hold Friday, but no new scope after Wednesday evening. Agreed?', isFinal: true },
      { startMs: 55400, endMs: 61900, speaker: 'Diego Alvarez', text: 'Agreed.', isFinal: true },
      { startMs: 61900, endMs: 70500, speaker: 'Sam Patel', text: 'Agreed. One more thing — should offline models be free during the beta, or gated?', isFinal: true },
      { startMs: 70500, endMs: 79200, speaker: 'Maya Chen', text: 'Free during the beta, then we decide. I do not want pricing to block the learning.', isFinal: true }
    ]
  },
  {
    note: {
      title: 'Customer discovery — Nova Health',
      dayOffset: -1,
      hour: 14,
      source: 'meeting',
      attendees: [
        attendee('Priya Raman', 'priya@novahealth.io', { role: 'organizer' }),
        attendee('Tom Becker', 'tom@novahealth.io'),
        attendee('You', 'you@acme.dev', { isSelf: true })
      ],
      summary: `## Summary
Priya runs clinical operations for 40 therapists and takes notes in every session. Their current workflow is Dragon dictation plus a Notion template, and the pain is not transcription quality — it is that nothing is structured afterwards.

## What they told us
- **Buying trigger:** a compliance audit asked for session summaries they could not produce.
- **Hard requirement:** audio never leaves their VPC; they will not sign a cloud DPA for transcripts.
- **Budget:** ~$400/month for the team, currently spent on dictation licenses.

## Objections
- "How do I know the local model is not hallucinating a diagnosis?"
- "What happens when the laptop is offline mid-session?"

## Next steps
- [ ] Send the security questionnaire (Priya)
- [ ] Demo the fully offline path with an air-gapped laptop (You)
- [ ] Map their note template to a recipe (You)`,
      privateNotes: `Priya is the economic buyer. Tom is the one who will actually deploy it.
Mentioned they dropped Otter because of a HIPAA question they could not answer.`,
      publicNotes: '',
      tags: ['discovery', 'healthcare'],
      isLive: false
    },
    segments: [
      { startMs: 0, endMs: 8100, speaker: 'Priya Raman', text: 'Thanks for making time. To give context, I run clinical operations for about forty therapists and every one of them takes notes during sessions.', isFinal: true },
      { startMs: 8100, endMs: 17600, speaker: 'Priya Raman', text: 'Today they use Dragon for dictation and then paste into a Notion template. The dictation part is fine. The problem is nothing is structured afterwards, so we cannot answer basic questions across sessions.', isFinal: true },
      { startMs: 17600, endMs: 25400, speaker: 'Tom Becker', text: 'The trigger was an audit. They asked for session summaries and we could not produce them without reading forty therapists worth of notes manually.', isFinal: true },
      { startMs: 25400, endMs: 33900, speaker: 'You', text: 'That is exactly the gap we built for. Can I ask what your constraint is on where the audio lives?', isFinal: true },
      { startMs: 33900, endMs: 44100, speaker: 'Priya Raman', text: 'Hard constraint: audio never leaves our environment. We will not sign a cloud DPA for transcripts. If the model cannot run on the laptop, we cannot use it.', isFinal: true },
      { startMs: 44100, endMs: 52300, speaker: 'Tom Becker', text: 'And what happens when a laptop goes offline in the middle of a session? Does it lose the transcript?', isFinal: true },
      { startMs: 52300, endMs: 61800, speaker: 'You', text: 'With the offline engine everything is already local, so going offline changes nothing. That is the main reason we do not stream audio out by default.', isFinal: true },
      { startMs: 61800, endMs: 70200, speaker: 'Priya Raman', text: 'Then the obvious question is how do I know the local model is not hallucinating a diagnosis in the summary.', isFinal: true },
      { startMs: 70200, endMs: 79400, speaker: 'You', text: 'Fair. We keep the transcript visible next to every claim, and the summary prompt is constrained to what was said. You can also keep summaries off entirely and only use structured notes.', isFinal: true }
    ]
  },
  {
    note: {
      title: '1:1 with Sam',
      dayOffset: -2,
      hour: 16,
      source: 'meeting',
      attendees: [
        attendee('Sam Patel', 'sam@acme.dev', { role: 'organizer' }),
        attendee('You', 'you@acme.dev', { isSelf: true })
      ],
      summary: `## Summary
Sam is energized by the offline work but wants a clearer owner for the model download UX. They raised that on-call rotations are lopsided and asked to move to a two-week swap.

## Agreed
- Sam owns model download + resume end to end.
- Two-week on-call rotation starting next month.
- Sam will pair with Diego on the loopback warm-up fix.

## Follow-ups
- [ ] Update the on-call calendar (You)
- [ ] Write the download UX spec (Sam)`,
      privateNotes: `Sam is ready for more scope. Consider them for the desktop lead role.
They mentioned wanting to present at the next all-hands.`,
      publicNotes: '',
      tags: ['1:1'],
      isLive: false
    },
    segments: [
      { startMs: 0, endMs: 5400, speaker: 'You', text: 'How are you feeling about the offline beta?', isFinal: true },
      { startMs: 5400, endMs: 14200, speaker: 'Sam Patel', text: 'Honestly it is the most interesting thing on the roadmap. The only thing that frustrates me is that the model download experience has no clear owner, so it keeps bouncing between me and Diego.', isFinal: true },
      { startMs: 14200, endMs: 21800, speaker: 'You', text: 'Then let us make you the owner end to end, including the resume logic and the UI states. Does that feel right?', isFinal: true },
      { startMs: 21800, endMs: 29400, speaker: 'Sam Patel', text: 'Yes, that helps a lot. I would rather own the whole slice than half of it.', isFinal: true },
      { startMs: 29400, endMs: 37100, speaker: 'Sam Patel', text: 'Separate topic: on-call is lopsided. I have been primary four rotations in a row.', isFinal: true },
      { startMs: 37100, endMs: 44900, speaker: 'You', text: 'That is not sustainable. Let us move to a strict two-week swap starting next month, I will update the calendar.', isFinal: true }
    ]
  }
]
/** Fills an empty database with the sample meetings used by the probe and self tests. */
export function seedDemoData(store: {
  listNotes(): Note[]
  createNote(input: Partial<Note>): Note
  appendSegment(noteId: string, segment: TranscriptSegment): void
}): void {
  if (store.listNotes().length > 0) return

  for (const demo of DEMO_NOTES) {
    const when = new Date()
    when.setDate(when.getDate() - demo.note.dayOffset)
    when.setHours(demo.note.hour, 0, 0, 0)
    const startedAt = when.getTime()
    const endedAt = startedAt + 30 * 60_000
    const note = store.createNote({
      title: demo.note.title,
      source: demo.note.source,
      attendees: demo.note.attendees,
      summary: demo.note.summary,
      startedAt,
      endedAt
    })
    for (const segment of demo.segments) {
      store.appendSegment(note.id, {
        id: `demo-${note.id}-${segment.startMs}`,
        speaker: segment.speaker,
        text: segment.text,
        startMs: segment.startMs,
        endMs: segment.endMs,
        isFinal: true
      })
    }
  }
}

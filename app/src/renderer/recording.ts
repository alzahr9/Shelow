import type { Note, TranscriptSegment } from '@shared/types'
import { api } from './api'
import { startCapture, type Capture } from './audio/capture'
import { store, toast } from './state/store'
import { friendlyError, reportError } from './ui/errors'

function engineName(): string | undefined {
  return store.get().settings.engines.asr.engine
}

let capture: Capture | null = null
let unsubscribers: Array<() => void> = []
let silenceTimer: number | null = null

function titleForNow(): string {
  const stamp = new Date().toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
  return `Meeting · ${stamp}`
}

function cleanup(): void {
  if (silenceTimer) {
    window.clearTimeout(silenceTimer)
    silenceTimer = null
  }
  for (const unsubscribe of unsubscribers) {
    try {
      unsubscribe()
    } catch {
      /* already detached */
    }
  }
  unsubscribers = []
}

/** Creates the note, starts audio capture and mirrors live transcript into the store. */
export async function startRecording(): Promise<void> {
  if (!api?.captureStart) {
    toast('Recording bridge is unavailable', 'error')
    return
  }
  if (store.get().recorder !== 'idle') return

  store.set({ recorder: 'starting' })

  let note: Note
  try {
    note = await api.createNote({ title: titleForNow(), source: 'meeting', startedAt: Date.now() })
  } catch (error) {
    store.set({ recorder: 'idle' })
    toast(`Could not create note: ${(error as Error).message}`, 'error')
    return
  }

  const settings = store.get().settings
  const usesOsCaptions = settings.engines.asr.engine === 'windows-captions'
  const wantsSystem = settings.transcribeSystemAudio !== false

  if (usesOsCaptions) {
    // Windows already listens and transcribes; capturing audio here would only
    // duplicate work (and whisper is not involved at all).
    try {
      await api.captureStart({ noteId: note.id, mic: false, system: true })
    } catch (error) {
      store.set({ recorder: 'idle' })
      toast(reportError('captions', error), 'error')
      return
    }
    unsubscribers.push(
      api.onCaptureState((state) => {
        store.set({ capture: state })
        if (!state.active && store.get().recorder === 'recording') store.set({ recorder: 'idle' })
        if (state.lastError) toast(friendlyError(state.lastError), 'error')
      })
    )
    unsubscribers.push(
      api.onCapturePartial((segment) => {
        const state = store.get()
        const others = state.livePartials.filter((row) => row.id !== segment.id)
        store.set({ livePartials: [...others, segment] })
      })
    )
    unsubscribers.push(
      api.onCaptureSegment((segment) => {
        const state = store.get()
        const partials = segment.replaces
          ? state.livePartials.filter((row) => row.id !== segment.replaces)
          : state.livePartials
        store.set({
          liveSegments: [...state.liveSegments, segment],
          livePartials: partials,
          transcriptVersion: state.transcriptVersion + 1
        })
      })
    )
    const notes = await api.listNotes()
    store.set({
      notes,
      selectedNoteId: note.id,
      recorder: 'recording',
      liveSegments: [],
      livePartials: [],
      levels: { mic: 0, system: 0 }
    })
    toast('Reading Windows captions — keep the Live captions window open', 'info', 6000)
    return
  }

  let heardAudio = false
  let lastLevelAt = 0
  let endedHandled = false
  const onEnded = (source: 'mic' | 'system') => {
    if (endedHandled) return
    endedHandled = true
    toast(
      source === 'system'
        ? 'System audio stopped — ending the session'
        : 'Microphone disconnected — ending the session',
      'error'
    )
    void stopRecording()
  }
  silenceTimer = window.setTimeout(() => {
    if (!heardAudio) {
      toast('No audio is reaching the app — check the microphone and Windows privacy settings', 'error')
    }
  }, 6_000)

  try {
    const started = await startCapture({
      mic: true,
      system: wantsSystem,
      noiseSuppression: settings.noiseSuppression,
      micDeviceId: settings.microphoneDeviceId ?? null,
      onEnded,
      onLevel: (source, peak) => {
        if (peak > 0.01) heardAudio = true
        const now = Date.now()
        if (now - lastLevelAt < 120) return
        lastLevelAt = now
        store.set({ levels: { ...store.get().levels, [source]: peak } })
      }
    })
    capture = started.capture
    if (started.warnings.length > 0) {
      console.log(`[capture] ${started.warnings.join(' · ')}`)
      toast(`Recording ${started.mic ? 'the microphone' : 'system audio'} only — ${started.warnings.join(' · ')}`, 'error')
    }
  } catch (error) {
    if (silenceTimer) window.clearTimeout(silenceTimer)
    store.set({ recorder: 'idle' })
    toast(`No audio device could be opened — ${(error as Error).message}`, 'error')
    return
  }

  unsubscribers.push(
    api.onCaptureState((state) => {
      store.set({ capture: state })
      if (!state.active && store.get().recorder === 'recording') store.set({ recorder: 'idle' })
      if (state.lastError) toast(friendlyError(state.lastError, engineName()), 'error')
    })
  )

  unsubscribers.push(
    api.onCapturePartial((segment) => {
      const state = store.get()
      const others = state.livePartials.filter((row) => row.id !== segment.id)
      store.set({ livePartials: [...others, segment] })
    })
  )

  unsubscribers.push(
    api.onCaptureSegment((segment) => {
      const state = store.get()
      const partials = segment.replaces
        ? state.livePartials.filter((row) => row.id !== segment.replaces)
        : state.livePartials.filter((row) => row.speaker !== segment.speaker)
      store.set({
        liveSegments: [...state.liveSegments, segment],
        livePartials: partials,
        transcriptVersion: state.transcriptVersion + 1
      })
    })
  )

  try {
    await api.captureStart({ noteId: note.id, mic: true, system: wantsSystem })
  } catch (error) {
    await capture.stop()
    capture = null
    cleanup()
    store.set({ recorder: 'idle' })
    toast(reportError('transcription', error, engineName()), 'error')
    return
  }

  const notes = await api.listNotes()
  store.set({ notes, selectedNoteId: note.id, recorder: 'recording', liveSegments: [], livePartials: [], levels: { mic: 0, system: 0 } })
}

export async function stopRecording(): Promise<void> {
  if (store.get().recorder === 'idle') return
  store.set({ recorder: 'stopping' })

  const state = store.get()
  const noteId = state.capture?.noteId ?? state.selectedNoteId
  const captured = state.liveSegments.length
  cleanup()

  try {
    // Both calls return right away: the pipeline keeps transcribing the last
    // utterances in the background, so a new recording can start immediately.
    await capture?.stop()
    capture = null
    await api.captureStop()
    if (noteId) await api.updateNote(noteId, { endedAt: Date.now(), isLive: false }).catch(() => undefined)
    const notes = await api.listNotes()
    store.set({
      notes,
      recorder: 'idle',
      liveSegments: [],
      livePartials: [],
      capture: null,
      levels: { mic: 0, system: 0 },
      transcriptVersion: state.transcriptVersion + 1
    })
    if (captured > 0) {
      toast(`Stopped · ${captured} lines captured, finishing the rest in the background`, 'success')
    } else {
      toast('Stopped — no audio reached the app. Check the mic in Settings → Capture', 'error')
    }
  } catch (error) {
    store.set({ recorder: 'idle', capture: null, levels: { mic: 0, system: 0 } })
    toast(reportError('stop', error), 'error')
  }
}

export function isRecording(): boolean {
  return store.get().recorder === 'recording'
}




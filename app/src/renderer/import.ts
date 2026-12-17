import { api } from './api'
import { refreshNotes } from './main'
import { store, toast } from './state/store'

const SAMPLE_RATE = 16000

/**
 * Import an audio or video file with Chromium's decoder, resample to 16 kHz mono
 * off-thread, then feed it through the same VAD + whisper pipeline used live.
 */
export async function importAudioFiles(chosen?: string[]): Promise<void> {
  let files = chosen
  if (!files) {
    if (!api?.pickAudio) return
    files = await api.pickAudio()
  }
  if (!files || files.length === 0) return

  for (const [index, file] of files.entries()) {
    const label = file.split(/[\\/]/).pop() ?? file
    try {
      if (!api?.readAudio) return
      store.set({ view: 'notes' })
      toast(`Reading ${label}…`)
      const payload = await api.readAudio(file)
      const bytes = payload.bytes instanceof Uint8Array ? payload.bytes : new Uint8Array(payload.bytes as ArrayBuffer)

      const probe = new AudioContext()
      const copy = new Uint8Array(bytes.length)
      copy.set(bytes)
      const decoded = await probe.decodeAudioData(copy.buffer)
      await probe.close()

      const frames = Math.ceil(decoded.duration * SAMPLE_RATE)
      const offline = new OfflineAudioContext(1, Math.max(1, frames), SAMPLE_RATE)
      const source = offline.createBufferSource()
      source.buffer = decoded
      source.connect(offline.destination)
      source.start()
      const rendered = await offline.startRendering()
      const pcm = rendered.getChannelData(0)

      const note = await api.createNote({
        title: payload.name.replace(/\.[^.]+$/, ''),
        source: 'upload',
        startedAt: Date.now()
      })
      store.set({ selectedNoteId: note.id })
      refreshNotes()

      const started = await api.captureStart({ noteId: note.id, mic: true, system: false })
      store.set({ capture: started, recorder: 'recording' })

      const chunk = SAMPLE_RATE
      for (let offset = 0; offset < pcm.length; offset += chunk) {
        api.pushAudio('mic', pcm.subarray(offset, offset + chunk))
        if (offset % (chunk * 30) === 0) await new Promise((resolve) => setTimeout(resolve, 25))
      }

      await api.captureStop()
      store.set({ recorder: 'idle', capture: null })
      store.set({ transcriptVersion: store.get().transcriptVersion + 1 })
      refreshNotes()
      toast(`Imported ${index + 1}/${files.length}: ${payload.name}`, 'success')

      try {
        await api.summarizeNote(note.id)
      } catch {
        /* notes can be generated later from the note view */
      }
    } catch (error) {
      toast(`${label}: ${error instanceof Error ? error.message : String(error)}`, 'error')
    }
  }
}
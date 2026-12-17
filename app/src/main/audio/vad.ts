/**
 * Energy based voice activity segmentation.
 *
 * Mirrors the reference app's streaming behaviour: 32 ms analysis windows over
 * 16 kHz audio, speech when the RMS of the newest window clears a threshold,
 * 256 ms of pre-roll so the first syllable is never clipped, 550 ms of hangover
 * to keep sentences together, a 9 s soft cut at the first natural pause so long
 * monologues stream, and a hard 25 s cut so transcripts stay usable.
 */

export interface SegmenterOptions {
  sampleRate?: number
  frameMs?: number
  threshold?: number
  preRollMs?: number
  hangoverMs?: number
  /** Cut a long monologue at the first short pause after this much speech. */
  chunkMs?: number
  minSpeechMs?: number
  maxSegmentMs?: number
  /** Snapshot needs this much speech before it is worth transcribing. */
  partialMinMs?: number
}

const DEFAULTS: Required<SegmenterOptions> = {
  sampleRate: 16_000,
  frameMs: 32,
  threshold: 0.01,
  preRollMs: 256,
  hangoverMs: 550,
  chunkMs: 9_000,
  minSpeechMs: 192,
  maxSegmentMs: 25_000,
  partialMinMs: 900
}

export interface SpeechSegment {
  /** 16 kHz mono samples. */
  pcm: Float32Array
  startMs: number
  endMs: number
  peak: number
}

export function rms(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0
  for (let index = from; index < to; index += 1) sum += samples[index] * samples[index]
  const length = Math.max(1, to - from)
  return Math.sqrt(sum / length)
}

export class Segmenter {
  private readonly options: Required<SegmenterOptions>
  private preRoll: number[] = []
  private active: number[] | null = null
  private activeStartMs = 0
  private speechMs = 0
  private silenceMs = 0
  private totalMs = 0
  private peak = 0

  constructor(options: SegmenterOptions = {}) {
    this.options = { ...DEFAULTS, ...options }
  }

  get optionsSnapshot(): Required<SegmenterOptions> {
    return this.options
  }

  get isSpeaking(): boolean {
    return this.active !== null
  }

  /** Feeds samples; returns every segment completed by this chunk. */
  push(samples: Float32Array): SpeechSegment[] {
    const { frameMs, sampleRate, threshold, preRollMs, hangoverMs, minSpeechMs, maxSegmentMs, chunkMs } = this.options
    const frameSize = Math.max(1, Math.round((frameMs / 1000) * sampleRate))
    const preRollMax = Math.round((preRollMs / 1000) * sampleRate)
    const completed: SpeechSegment[] = []

    let offset = 0
    while (offset < samples.length) {
      const size = Math.min(frameSize, samples.length - offset)
      const frame = samples.subarray(offset, offset + size)
      const level = rms(frame)
      const frameMsActual = (size / sampleRate) * 1000
      offset += size

      const isVoice = level >= threshold
      this.totalMs += frameMsActual

      if (this.active === null) {
        // Idle: keep a rolling pre-roll window so the onset is not clipped.
        this.preRoll.push(...frame)
        const overflow = this.preRoll.length - preRollMax
        if (overflow > 0) this.preRoll.splice(0, overflow)

        if (isVoice) {
          this.active = [...this.preRoll]
          this.preRoll = []
          this.activeStartMs = this.totalMs - (this.active.length / sampleRate) * 1000
          this.speechMs = frameMsActual
          this.silenceMs = 0
          this.peak = level
        }
        continue
      }

      this.active.push(...frame)
      if (isVoice) {
        this.speechMs += frameMsActual
        this.silenceMs = 0
        this.peak = Math.max(this.peak, level)
      } else {
        this.silenceMs += frameMsActual
      }

      const durationMs = (this.active.length / sampleRate) * 1000
      const hanging = this.silenceMs >= hangoverMs
      const tooLong = durationMs >= maxSegmentMs
      // Long continuous speech would otherwise sit in one blob until the speaker
      // stops; cut at a short inter-word gap so text keeps flowing.
      const softCut = durationMs >= chunkMs && this.silenceMs >= 120

      if (hanging || tooLong || softCut) {
        const pcm = Float32Array.from(this.active)
        const endMs = this.activeStartMs + durationMs
        if (this.speechMs >= minSpeechMs) {
          completed.push({
            pcm: tooLong && hanging ? trimTrailingSilence(pcm, sampleRate, hangoverMs) : pcm,
            startMs: Math.round(this.activeStartMs),
            endMs: Math.round(endMs),
            peak: this.peak
          })
        }
        this.active = null
        this.speechMs = 0
        this.silenceMs = 0
        this.peak = 0
        this.preRoll = []
        // The frames that ended the segment are also the start of the next pre-roll.
        this.preRoll.push(...frame)
      }
    }

    return completed
  }

  /**
   * The speech that is still in progress, without ending it. Used to show words
   * on screen while someone is talking instead of waiting for a pause.
   */
  snapshot(): SpeechSegment | null {
    if (this.active === null) return null
    const { sampleRate, minSpeechMs, partialMinMs = 900 } = this.options
    const durationMs = (this.active.length / sampleRate) * 1000
    if (this.speechMs < minSpeechMs || durationMs < partialMinMs) return null
    return {
      pcm: Float32Array.from(this.active),
      startMs: Math.round(this.activeStartMs),
      endMs: Math.round(this.activeStartMs + durationMs),
      peak: this.peak
    }
  }
  /** Forces the in-progress segment out (used when the user stops recording). */
  flush(): SpeechSegment[] {
    if (this.active === null) return []
    const { sampleRate, minSpeechMs } = this.options
    const pcm = Float32Array.from(this.active)
    const durationMs = (pcm.length / sampleRate) * 1000
    this.active = null
    if (this.speechMs < minSpeechMs) {
      this.speechMs = 0
      this.silenceMs = 0
      this.preRoll = []
      return []
    }
    const segment: SpeechSegment = {
      pcm,
      startMs: Math.round(this.activeStartMs),
      endMs: Math.round(this.activeStartMs + durationMs),
      peak: this.peak
    }
    this.speechMs = 0
    this.silenceMs = 0
    this.peak = 0
    this.preRoll = []
    return [segment]
  }
}

function trimTrailingSilence(pcm: Float32Array, sampleRate: number, keepMs: number): Float32Array {
  const keep = Math.round((keepMs / 1000) * sampleRate)
  if (pcm.length <= keep) return pcm
  return pcm.subarray(0, pcm.length)
}

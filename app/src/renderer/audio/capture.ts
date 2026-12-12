import { api } from '../api'

const TARGET_RATE = 16_000

export interface CaptureOptions {
  mic: boolean
  system: boolean
  noiseSuppression: boolean
  /** Called with the loudest sample of each batch so the UI can show a live level. */
  onLevel?: (source: 'mic' | 'system', peak: number) => void
  /**
   * Fires when the OS or the user ends a track (device unplugged, call ended,
   * loopback revoked). The recording screen uses it to shut the session down
   * instead of leaving the UI in a state that says "recording" while deaf.
   */
  onEnded?: (source: 'mic' | 'system') => void
}

function peakOf(samples: Float32Array): number {
  let peak = 0
  for (let index = 0; index < samples.length; index += 8) {
    const value = Math.abs(samples[index])
    if (value > peak) peak = value
  }
  return peak
}

interface SourceGraph {
  source: 'mic' | 'system'
  context: AudioContext
  stream: MediaStream
  node: AudioWorkletNode
  resampler: LinearResampler
  active: boolean
}

/**
 * Linear fraction resampler used when the browser refuses a 16 kHz context.
 * Keeps the fractional read position across batches so no sample is dropped or
 * duplicated at chunk boundaries.
 */
class LinearResampler {
  private readonly step: number
  private tail = new Float32Array(0)
  private position = 0

  constructor(from: number, to: number) {
    this.step = from / to
  }

  get passthrough(): boolean {
    return this.step === 1
  }

  process(input: Float32Array): Float32Array {
    if (this.passthrough) return input
    const merged = new Float32Array(this.tail.length + input.length)
    merged.set(this.tail, 0)
    merged.set(input, this.tail.length)

    const available = merged.length - 1
    const outLength = Math.max(0, Math.floor((available - this.position) / this.step))
    const output = new Float32Array(outLength)
    let read = this.position
    for (let index = 0; index < outLength; index += 1) {
      const left = Math.floor(read)
      const fraction = read - left
      output[index] = merged[left] * (1 - fraction) + merged[left + 1] * fraction
      read += this.step
    }

    this.position = read - available
    this.tail = merged.slice(Math.max(0, Math.floor(read)))
    this.position = Math.max(0, read - Math.floor(read))
    return output
  }
}

export class Capture {
  private graphs: SourceGraph[] = []
  private stopped = false

  get sources(): string[] {
    return this.graphs.map((graph) => graph.source)
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    for (const graph of this.graphs) {
      graph.active = false
      graph.node.port.onmessage = null
      try {
        graph.node.disconnect()
      } catch {
        /* already gone */
      }
      for (const track of graph.stream.getTracks()) track.stop()
      await graph.context.close().catch(() => undefined)
    }
    this.graphs = []
  }
}

async function buildGraph(
  source: 'mic' | 'system',
  stream: MediaStream,
  onLevel?: (source: 'mic' | 'system', peak: number) => void,
  onEnded?: (source: 'mic' | 'system') => void
): Promise<SourceGraph> {
  const context = new AudioContext({ sampleRate: TARGET_RATE, latencyHint: 'interactive' })
  await context.audioWorklet.addModule('/audio/worklet.js')

  const node = new AudioWorkletNode(context, 'shelow-capture', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit'
  })

  // A muted sink keeps the graph pulling audio without echoing to the speakers.
  const sink = context.createGain()
  sink.gain.value = 0
  const sourceNode = context.createMediaStreamSource(stream)
  sourceNode.connect(node)
  node.connect(sink)
  sink.connect(context.destination)

  const resampler = new LinearResampler(context.sampleRate, TARGET_RATE)
  const graph: SourceGraph = { source, context, stream, node, resampler, active: true }

  node.port.onmessage = (event: MessageEvent<Float32Array>) => {
    if (!graph.active) return
    const samples = resampler.process(event.data)
    if (samples.length === 0) return
    onLevel?.(source, peakOf(samples))
    api.pushAudio(source, samples)
  }

  for (const track of stream.getAudioTracks()) {
    track.onended = () => {
      if (!graph.active) return
      graph.active = false
      onEnded?.(source)
    }
  }

  return graph
}

/**
 * Starts microphone and/or desktop audio capture and streams 16 kHz float
 * batches to the main process, which runs VAD + whisper on them.
 */
export interface CaptureStartResult {
  capture: Capture
  mic: boolean
  system: boolean
  warnings: string[]
}

const messageOf = (error: unknown): string => {
  const name = (error as { name?: string })?.name ?? ''
  const text = (error as Error)?.message ?? String(error)
  if (name === 'NotAllowedError') return 'permission denied'
  if (name === 'NotFoundError') return 'no device found'
  if (name === 'NotReadableError') return 'device is busy or held by another app'
  return text
}

async function openMic(
  deviceId: string | null | undefined,
  noise: boolean
): Promise<MediaStream> {
  const base: MediaTrackConstraints = {
    channelCount: 1,
    echoCancellation: noise,
    noiseSuppression: noise,
    autoGainControl: true
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { ...base, deviceId: { exact: deviceId } } : base
    })
  } catch (error) {
    // A remembered device can be unplugged; fall back to the Windows default.
    if (!deviceId) throw error
    return navigator.mediaDevices.getUserMedia({ audio: base })
  }
}

async function openSystem(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: {
      channelCount: 1,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    }
  })
  for (const track of stream.getVideoTracks()) track.stop()
  if (stream.getAudioTracks().length === 0) {
    for (const track of stream.getTracks()) track.stop()
    throw new Error('no loopback audio track was offered')
  }
  return stream
}

/**
 * Opens the requested sources independently: a denied or busy system-audio
 * device must not take the microphone down with it, and vice versa.
 */
export async function startCapture(
  options: CaptureOptions & { micDeviceId?: string | null }
): Promise<CaptureStartResult> {
  const capture = new Capture()
  const warnings: string[] = []
  let mic = false
  let system = false

  if (options.mic) {
    try {
      const stream = await openMic(options.micDeviceId, options.noiseSuppression)
      const graph = await buildGraph('mic', stream, options.onLevel, options.onEnded)
      ;(capture as unknown as { graphs: SourceGraph[] }).graphs.push(graph)
      mic = true
    } catch (error) {
      warnings.push(`microphone: ${messageOf(error)}`)
    }
  }

  if (options.system) {
    try {
      const stream = await openSystem()
      const graph = await buildGraph('system', stream, options.onLevel, options.onEnded)
      ;(capture as unknown as { graphs: SourceGraph[] }).graphs.push(graph)
      system = true
    } catch (error) {
      warnings.push(`system audio: ${messageOf(error)}`)
    }
  }

  if (!mic && !system) {
    await capture.stop()
    throw new Error(warnings.join(' · ') || 'no audio source could be opened')
  }

  return { capture, mic, system, warnings }
}

/** Lists microphones for the Settings picker. */
export async function listAudioInputs(): Promise<Array<{ deviceId: string; label: string }>> {
  const devices = await navigator.mediaDevices.enumerateDevices()
  const inputs = devices.filter((device) => device.kind === 'audioinput')
  return inputs.map((device, index) => ({
    deviceId: device.deviceId,
    label: device.label || `Microphone ${index + 1}`
  }))
}

/**
 * Records a few seconds from one microphone and reports the loudest sample, so
 * the UI can show a real meter before a meeting starts.
 */
export async function testMicrophone(
  deviceId: string | null | undefined,
  durationMs = 2500
): Promise<{ ok: boolean; peak: number; label: string; error?: string }> {
  let stream: MediaStream | null = null
  let context: AudioContext | null = null
  try {
    stream = await openMic(deviceId, false)
    const track = stream.getAudioTracks()[0]
    const label = track?.label ?? 'Microphone'
    context = new AudioContext()
    const source = context.createMediaStreamSource(stream)
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    source.connect(analyser)
    const buffer = new Float32Array(analyser.fftSize)
    let peak = 0
    const until = Date.now() + durationMs
    while (Date.now() < until) {
      analyser.getFloatTimeDomainData(buffer)
      for (let index = 0; index < buffer.length; index += 4) {
        const value = Math.abs(buffer[index])
        if (value > peak) peak = value
      }
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    return { ok: peak > 0.005, peak, label }
  } catch (error) {
    return { ok: false, peak: 0, label: '', error: messageOf(error) }
  } finally {
    for (const track of stream?.getTracks() ?? []) track.stop()
    await context?.close().catch(() => undefined)
  }
}

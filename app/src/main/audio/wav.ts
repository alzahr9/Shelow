/** Minimal 16-bit PCM WAV encoding for the audio we hand to local engines. */

export const TARGET_SAMPLE_RATE = 16_000

export function encodeWav(pcm: Float32Array, sampleRate = TARGET_SAMPLE_RATE, channels = 1): Buffer {
  const bytesPerSample = 2
  const dataBytes = pcm.length * bytesPerSample
  const buffer = Buffer.alloc(44 + dataBytes)

  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + dataBytes, 4)
  buffer.write('WAVE', 8, 'ascii')
  buffer.write('fmt ', 12, 'ascii')
  buffer.writeUInt32LE(16, 16) // PCM chunk size
  buffer.writeUInt16LE(1, 20) // format = PCM
  buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * channels * bytesPerSample, 28)
  buffer.writeUInt16LE(channels * bytesPerSample, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(dataBytes, 40)

  let offset = 44
  for (let index = 0; index < pcm.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[index]))
    buffer.writeInt16LE(Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff), offset)
    offset += bytesPerSample
  }

  return buffer
}

/** Decodes 16-bit PCM WAV (mono or stereo) into mono float samples. */
export function decodeWav(buffer: Buffer): { pcm: Float32Array; sampleRate: number; channels: number } {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('not a RIFF/WAVE buffer')
  }

  let offset = 12
  let sampleRate = TARGET_SAMPLE_RATE
  let channels = 1
  let bitsPerSample = 16
  let dataOffset = -1
  let dataLength = 0

  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      channels = buffer.readUInt16LE(body + 2)
      sampleRate = buffer.readUInt32LE(body + 4)
      bitsPerSample = buffer.readUInt16LE(body + 14)
    } else if (id === 'data') {
      dataOffset = body
      dataLength = Math.min(size, buffer.length - body)
      break
    }
    offset = body + size + (size % 2)
  }

  if (dataOffset < 0) throw new Error('missing data chunk')
  if (bitsPerSample !== 16) throw new Error(`unsupported bit depth ${bitsPerSample}`)

  const frames = Math.floor(dataLength / (2 * channels))
  const pcm = new Float32Array(frames)
  for (let frame = 0; frame < frames; frame += 1) {
    let sum = 0
    for (let channel = 0; channel < channels; channel += 1) {
      const value = buffer.readInt16LE(dataOffset + (frame * channels + channel) * 2)
      sum += value < 0 ? value / 0x8000 : value / 0x7fff
    }
    pcm[frame] = sum / channels
  }

  return { pcm, sampleRate, channels }
}

/** Linear resampling to the engine's expected rate. */
export function resample(pcm: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return pcm
  const ratio = to / from
  const length = Math.max(1, Math.round(pcm.length * ratio))
  const output = new Float32Array(length)
  for (let index = 0; index < length; index += 1) {
    const position = index / ratio
    const lower = Math.floor(position)
    const upper = Math.min(pcm.length - 1, lower + 1)
    const weight = position - lower
    output[index] = pcm[lower] * (1 - weight) + pcm[upper] * weight
  }
  return output
}

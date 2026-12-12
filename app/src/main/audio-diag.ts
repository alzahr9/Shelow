import type { BrowserWindow } from 'electron'
import fs from 'node:fs'

/**
 * Headless audio probe: enumerates inputs, opens the default microphone and the
 * system loopback, and reports the loudest sample of each. Enabled through
 * `GC_AUDIO_DIAG=1` while developing the capture path.
 */
export async function runAudioDiag(win: BrowserWindow): Promise<string> {
  const script = `(async () => {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const inputs = devices
      .filter((device) => device.kind === 'audioinput')
      .map((device, index) => ({ id: device.deviceId, label: device.label || 'input ' + (index + 1) }))

    const tone = await (async () => {
      try {
        const ctx = new AudioContext()
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.frequency.value = 440
        gain.gain.value = 0.25
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start()
        return { stop: async () => { try { osc.stop() } catch {} await ctx.close().catch(() => undefined) } }
      } catch {
        return { stop: async () => undefined }
      }
    })()

    const measure = async (stream, ms) => {
      const context = new AudioContext()
      const source = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 2048
      source.connect(analyser)
      const buffer = new Float32Array(analyser.fftSize)
      let peak = 0
      const until = Date.now() + ms
      while (Date.now() < until) {
        analyser.getFloatTimeDomainData(buffer)
        for (let i = 0; i < buffer.length; i += 4) {
          const value = Math.abs(buffer[i])
          if (value > peak) peak = value
        }
        await new Promise((resolve) => setTimeout(resolve, 60))
      }
      await context.close().catch(() => undefined)
      const track = stream.getAudioTracks()[0]
      const settings = track && track.getSettings ? track.getSettings() : {}
      for (const t of stream.getTracks()) t.stop()
      return { peak, settings }
    }

    const out = { inputs, mic: null, system: null, secure: window.isSecureContext }

    const perDevice = []
    for (const input of inputs) {
      if (input.id === 'default' || input.id === 'communications') continue
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: { exact: input.id }, channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        })
        const measured = await measure(stream, 1800)
        perDevice.push({ id: input.id.slice(0, 8), label: input.label, peak: Number(measured.peak.toFixed(5)), settings: { rate: measured.settings.sampleRate, channels: measured.settings.channelCount } })
      } catch (error) {
        perDevice.push({ id: input.id.slice(0, 8), label: input.label, error: String(error.message || error) })
      }
    }
    out.devices = perDevice

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      })
      const label = stream.getAudioTracks()[0]?.label ?? 'default'
      const measured = await measure(stream, 2500)
      out.mic = { ok: true, label, peak: measured.peak, settings: measured.settings }
    } catch (error) {
      out.mic = { ok: false, name: error.name, message: String(error.message || error) }
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      for (const track of stream.getVideoTracks()) track.stop()
      if (stream.getAudioTracks().length === 0) throw new Error('no audio track returned')
      const label = stream.getAudioTracks()[0].label
      const measured = await measure(stream, 3000)
      out.system = { ok: true, label, peak: measured.peak, settings: measured.settings }
    } catch (error) {
      out.system = { ok: false, name: error.name, message: String(error.message || error) }
    }

    await tone.stop()
    return out
  })()`

  try {
    const result = await win.webContents.executeJavaScript(script, true)
    const line = `[audio] ${JSON.stringify(result)}`
    if (process.env.GC_LOG) {
      try {
        fs.appendFileSync(process.env.GC_LOG, `${line}\n`)
      } catch {
        /* nothing else to try */
      }
    }
    return line
  } catch (error) {
    const line = `[audio] {"fatal":"${String((error as Error).message ?? error)}"}`
    if (process.env.GC_LOG) {
      try {
        fs.appendFileSync(process.env.GC_LOG, `${line}\n`)
      } catch {
        /* ignore */
      }
    }
    return line
  }
}

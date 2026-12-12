// Audio worklet that turns a media stream into fixed 100 ms mono float batches.
// Loaded through the loopback server (same-origin, so the page CSP allows it).
class ShelowCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    // 100 ms at the context sample rate.
    this.frame = new Float32Array(Math.round(sampleRate / 10))
    this.filled = 0
  }

  process(inputs) {
    const input = inputs[0]
    const channel = input && input[0]
    if (channel && channel.length) {
      for (let index = 0; index < channel.length; index += 1) {
        this.frame[this.filled] = channel[index]
        this.filled += 1
        if (this.filled === this.frame.length) {
          this.port.postMessage(this.frame.slice(0))
          this.filled = 0
        }
      }
    }
    return true
  }
}

registerProcessor('shelow-capture', ShelowCaptureProcessor)

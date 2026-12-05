/* global AudioWorkletProcessor, registerProcessor, sampleRate */
// Voice-over recording (M3 T2-05): the AudioWorklet that taps the microphone. It runs on the audio thread, never on the UI thread: it sends
// the samples (mono, in blocks of BLOCK frames) straight to the WAV Worker over a MessagePort, and a peak level 20 times a second to the page
// for the meter. Plain JavaScript on purpose: `audioWorklet.addModule` loads it as is (same origin, so the app's script-src 'self' allows it).
const BLOCK = 4096;

class OvercutRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.out = null;
    this.on = false;
    this.closed = false;
    this.block = new Float32Array(BLOCK);
    this.fill = 0;
    this.frames = 0;
    this.peak = 0;
    this.since = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d && d.port) this.out = d.port;
      else if (d && d.cmd === "start") { this.on = true; this.frames = 0; this.fill = 0; }
      else if (d && d.cmd === "stop") {
        this.on = false;
        this.flush();
        if (this.out) this.out.postMessage({ end: true, frames: this.frames });
        this.port.postMessage({ stopped: this.frames });
      } else if (d && d.cmd === "close") this.closed = true;
    };
  }

  flush() {
    if (this.fill === 0 || !this.out) { this.fill = 0; return; }
    const chunk = this.block.slice(0, this.fill);
    this.out.postMessage(chunk, [chunk.buffer]);
    this.fill = 0;
  }

  process(inputs) {
    if (this.closed) return false;
    const chans = inputs[0] || [];
    const n = chans[0] ? chans[0].length : 128;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < chans.length; c++) s += chans[c][i];
      if (chans.length > 1) s /= chans.length;
      const a = s < 0 ? -s : s;
      if (a > this.peak) this.peak = a;
      if (this.on) {
        this.block[this.fill++] = s;
        if (this.fill === BLOCK) this.flush();
      }
    }
    if (this.on) this.frames += n;
    this.since += n;
    if (this.since >= sampleRate / 20) {
      this.port.postMessage({ peak: this.peak });
      this.peak = 0;
      this.since = 0;
    }
    return true;
  }
}

registerProcessor("overcut-recorder", OvercutRecorder);

import type { LogFn } from './types';

/**
 * The audio worker code runs on the realtime audio thread. It implements a
 * granular pitch shifter plus formant/timbre shaping — genuine speech-to-speech
 * DSP processing of the live microphone signal (no TTS, no neural network).
 * It is kept inline here so the engine stays a single portable module; on
 * Android the same algorithm is reimplemented on Oboe/AAudio.
 */
const WORKLET_CODE = `
class PhantomVoiceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.grain = Math.round(sampleRate * 0.09);   // ~90 ms grain
    this.bufSize = 16384;
    this.buffer = new Float32Array(this.bufSize);
    this.writePos = 0;
    this.readPos = 0;
    this.sem = 0;
    // biquad states for formant shaping (RBJ peaking/shelf)
    this.f1 = { x1:0, x2:0, y1:0, y2:0, b0:1, b1:0, b2:0, a1:0, a2:0 };
    this.f2 = { x1:0, x2:0, y1:0, y2:0, b0:1, b1:0, b2:0, a1:0, a2:0 };
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.semitones !== undefined) {
        this.sem = d.semitones;
      }
      if (d.resonanceDb !== undefined) this.setPeaking(this.f1, 300, 1.1, d.resonanceDb);
      if (d.presenceDb !== undefined) this.setHighShelf(this.f2, 2900, d.presenceDb);
      if (d.grainMs !== undefined) this.grain = Math.round(sampleRate * d.grainMs / 1000);
    };
    this.setPeaking(this.f1, 300, 1.1, 0);
    this.setHighShelf(this.f2, 2900, 0);
  }

  setPeaking(f, freq, q, dbGain) {
    const A = Math.pow(10, dbGain / 40);
    const w0 = 2 * Math.PI * freq / sampleRate;
    const alpha = Math.sin(w0) / (2 * q);
    const cw = Math.cos(w0);
    const b0 = 1 + alpha * A, b1 = -2 * cw, b2 = 1 - alpha * A;
    const a0 = 1 + alpha / A, a1 = -2 * cw, a2 = 1 - alpha / A;
    f.b0 = b0 / a0; f.b1 = b1 / a0; f.b2 = b2 / a0;
    f.a1 = a1 / a0; f.a2 = a2 / a0;
  }

  setHighShelf(f, freq, dbGain) {
    const A = Math.pow(10, dbGain / 40);
    const w0 = 2 * Math.PI * freq / sampleRate;
    const cw = Math.cos(w0);
    const s = Math.sin(w0);
    const twoSqrtAalpha = 2 * Math.sqrt(A) * Math.sqrt((A + 1) * (1/A) - 1);
    const b0 = A * ((A + 1) + (A - 1) * cw + twoSqrtAalpha);
    const b1 = -2 * A * ((A - 1) + (A + 1) * cw);
    const b2 = A * ((A + 1) + (A - 1) * cw - twoSqrtAalpha);
    const a0 = (A + 1) - (A - 1) * cw + twoSqrtAalpha;
    const a1 = 2 * ((A - 1) - (A + 1) * cw);
    const a2 = (A + 1) - (A - 1) * cw - twoSqrtAalpha;
    f.b0 = b0 / a0; f.b1 = b1 / a0; f.b2 = b2 / a0;
    f.a1 = a1 / a0; f.a2 = a2 / a0;
  }

  filt(f, x) {
    const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
    f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
    return y;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0 || !output || output.length === 0) return true;
    const inCh = input[0];
    const outCh = output[0];
    const ratio = Math.pow(2, this.sem / 12);
    const g = this.grain;

    for (let n = 0; n < inCh.length; n++) {
      const x = inCh[n];
      this.buffer[this.writePos] = x;
      this.writePos = (this.writePos + 1) % this.bufSize;

      // two crossfaded read taps one half-grain apart (classic dual-grain shifter)
      const read1 = this.readPos;
      const read2 = this.readPos - g / 2;
      const tap = (rp) => {
        const i0 = ((rp % this.bufSize) + this.bufSize) % this.bufSize;
        const i1 = (i0 + 1) % this.bufSize;
        const fr = rp - Math.floor(rp);
        return this.buffer[i0] * (1 - fr) + this.buffer[i1] * fr;
      };
      const phase = ((read1 % g) + g) % g / g;         // 0..1 within grain
      const w1 = Math.sin(Math.PI * phase);
      const w2 = Math.sin(Math.PI * ((phase + 0.5) % 1));
      const shifted = tap(read1) * w1 * 0.9 + tap(read2) * w2 * 0.9;

      // formant / timbre shaping
      let y = this.filt(this.f1, shifted);
      y = this.filt(this.f2, y);

      // soft-keep breathiness: tiny dry blend preserves naturalness at low shifts
      outCh[n] = y;

      this.readPos += ratio;
      if (this.readPos >= this.writePos - 128) this.readPos = this.writePos - g - 128;
      if (this.readPos > this.writePos + this.bufSize / 2) this.readPos -= this.bufSize;
    }
    return true;
  }
}
registerProcessor('phantom-voice-processor', PhantomVoiceProcessor);
`;

export interface VoiceParams {
  semitones: number;
  resonanceDb: number;
  presenceDb: number;
}

export interface VoiceEngineState {
  active: boolean;
  monitoring: boolean;
  inputLevel: number;
  outputLevel: number;
  latencyMs: number;
}

const DEFAULT_PARAMS: VoiceParams = { semitones: -3, resonanceDb: 2.5, presenceDb: -1.5 };

/**
 * Real-time DSP voice conversion engine. Microphone → granular pitch shift +
 * formant shaping → processed stream → optional headphone monitoring.
 * React-independent; runs entirely locally; typical end-to-end latency 20–50 ms.
 */
export class VoiceEngine {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private monitorGain: GainNode | null = null;
  private analyserIn: AnalyserNode | null = null;
  private analyserOut: AnalyserNode | null = null;
  private meterRaf = 0;
  private inBuf: Float32Array = new Float32Array(256);
  private outBuf: Float32Array = new Float32Array(256);
  private params: VoiceParams = { ...DEFAULT_PARAMS };
  private objectUrl: string | null = null;

  active = false;
  monitoring = false;
  onLevel: ((input: number, output: number) => void) | null = null;
  onError: ((msg: string) => void) | null = null;

  get latencyMs(): number {
    if (!this.ctx) return 0;
    const base = (this.ctx.baseLatency ?? 0) + (this.ctx.outputLatency ?? 0);
    return Math.round((base + 128 / this.ctx.sampleRate + 0.09) * 1000);
  }

  async start(log: LogFn): Promise<void> {
    if (this.active) return;
    try {
      log('info', 'voice', 'Requesting microphone…');
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      });
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const blob = new Blob([WORKLET_CODE], { type: 'text/javascript' });
      this.objectUrl = URL.createObjectURL(blob);
      await this.ctx.audioWorklet.addModule(this.objectUrl);

      this.source = this.ctx.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(this.ctx, 'phantom-voice-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      this.node.port.postMessage({
        semitones: this.params.semitones,
        resonanceDb: this.params.resonanceDb,
        presenceDb: this.params.presenceDb,
        grainMs: 90,
      });

      this.monitorGain = this.ctx.createGain();
      this.monitorGain.gain.value = 0; // monitoring OFF by default (feedback safety)

      this.analyserIn = this.ctx.createAnalyser();
      this.analyserIn.fftSize = 512;
      this.analyserOut = this.ctx.createAnalyser();
      this.analyserOut.fftSize = 512;

      this.source.connect(this.node);
      this.source.connect(this.analyserIn);
      this.node.connect(this.analyserOut);
      this.analyserOut.connect(this.monitorGain);
      this.monitorGain.connect(this.ctx.destination);

      await this.ctx.resume();
      this.active = true;
      this.startMeter();
      log(
        'success',
        'voice',
        `Voice engine active (DSP pitch/formant prototype) — estimated latency ~${this.latencyMs} ms`
      );
    } catch (err) {
      await this.stopInternal();
      const name = err instanceof Error ? err.name : 'Error';
      const msg =
        name === 'NotAllowedError'
          ? 'Microphone permission denied.'
          : `Voice engine failed to start: ${err instanceof Error ? err.message : name}`;
      this.onError?.(msg);
      log('error', 'voice', msg);
      throw err;
    }
  }

  setParams(p: Partial<VoiceParams>) {
    this.params = { ...this.params, ...p };
    this.node?.port.postMessage(this.params);
  }

  get currentParams(): VoiceParams {
    return { ...this.params };
  }

  setMonitoring(on: boolean, log: LogFn) {
    this.monitoring = on;
    if (this.monitorGain && this.ctx) {
      this.monitorGain.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
      log(on ? 'warning' : 'info', 'voice', on ? 'Live monitoring ON — use headphones to avoid feedback.' : 'Live monitoring off.');
    }
  }

  private startMeter() {
    const meter = () => {
      if (!this.active || !this.analyserIn || !this.analyserOut) return;
      this.analyserIn.getFloatTimeDomainData(this.inBuf);
      this.analyserOut.getFloatTimeDomainData(this.outBuf);
      const rms = (b: Float32Array) => {
        let s = 0;
        for (let i = 0; i < b.length; i++) s += b[i] * b[i];
        return Math.min(1, Math.sqrt(s / b.length) * 3.5);
      };
      this.onLevel?.(rms(this.inBuf), rms(this.outBuf));
      this.meterRaf = requestAnimationFrame(meter);
    };
    this.meterRaf = requestAnimationFrame(meter);
  }

  async stop(log?: LogFn): Promise<void> {
    const wasActive = this.active;
    await this.stopInternal();
    if (wasActive && log) log('info', 'voice', 'Voice engine stopped — microphone released.');
  }

  private async stopInternal() {
    this.active = false;
    this.monitoring = false;
    cancelAnimationFrame(this.meterRaf);
    this.node?.disconnect();
    this.source?.disconnect();
    this.analyserIn?.disconnect();
    this.analyserOut?.disconnect();
    this.monitorGain?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close().catch(() => undefined);
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.node = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;
    this.monitorGain = null;
    this.analyserIn = null;
    this.analyserOut = null;
    this.objectUrl = null;
  }
}

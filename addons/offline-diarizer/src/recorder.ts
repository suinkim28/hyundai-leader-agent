export interface LiveRecordingCallbacks {
  onLevel: (rms: number) => void;
  onElapsed: (sec: number) => void;
  onCaption: (caption: { startSec: number; endSec: number; text: string }) => void;
  onError: (message: string) => void;
}

function downsampleBuffer(input: Float32Array, inputRate: number, targetRate = 16000): Int16Array {
  if (inputRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < input.length; i++) {
      accum += input[i];
      count++;
    }
    const sample = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    result[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export class LocalMeetingRecorder {
  private meetingId: string;
  private callbacks: LiveRecordingCallbacks;
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private paused = false;
  private stopped = false;

  private pendingDiskPcm: Int16Array[] = [];
  private pendingSttPcm: Int16Array[] = [];
  private sttBufferSamples = 0;
  private sttWindowStartSec = 0;
  private totalRecordedSamples = 0;
  private sttInFlight = false;
  private flushTimer: number | null = null;

  constructor(meetingId: string, callbacks: LiveRecordingCallbacks) {
    this.meetingId = meetingId;
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video: false
    });

    this.audioCtx = new AudioContext();
    const source = this.audioCtx.createMediaStreamSource(this.mediaStream);
    this.processor = this.audioCtx.createScriptProcessor(4096, 1, 1);

    this.processor.onaudioprocess = (event) => {
      if (this.paused || this.stopped || !this.audioCtx) return;
      const input = event.inputBuffer.getChannelData(0);

      let sq = 0;
      for (let i = 0; i < input.length; i++) {
        sq += input[i] * input[i];
      }
      const rms = Math.sqrt(sq / Math.max(1, input.length));
      this.callbacks.onLevel(Math.min(1, rms * 5));

      const pcm16 = downsampleBuffer(input, this.audioCtx.sampleRate, 16000);
      this.pendingDiskPcm.push(pcm16);
      this.pendingSttPcm.push(pcm16);
      this.sttBufferSamples += pcm16.length;
      this.totalRecordedSamples += pcm16.length;
      this.callbacks.onElapsed(this.totalRecordedSamples / 16000);
    };

    source.connect(this.processor);
    this.processor.connect(this.audioCtx.destination);

    this.flushTimer = window.setInterval(() => {
      void this.flushDisk();
      void this.maybeTranscribeLiveChunk();
    }, 1000);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.callbacks.onLevel(0);
  }

  private mergeInt16(chunks: Int16Array[]): Int16Array {
    const total = chunks.reduce((acc, c) => acc + c.length, 0);
    const out = new Int16Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  private async flushDisk(): Promise<void> {
    if (this.pendingDiskPcm.length === 0) return;
    const chunks = this.pendingDiskPcm;
    this.pendingDiskPcm = [];
    const merged = this.mergeInt16(chunks);
    try {
      const ab = merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength) as ArrayBuffer;
      await window.diarizerApi.appendRecordingChunk(this.meetingId, ab);
    } catch (err) {
      this.callbacks.onError(err instanceof Error ? err.message : String(err));
    }
  }

  private async maybeTranscribeLiveChunk(): Promise<void> {
    const minSamples = 16000 * 6;
    if (this.sttInFlight || this.sttBufferSamples < minSamples) return;

    const chunks = this.pendingSttPcm;
    this.pendingSttPcm = [];
    const sampleCount = this.sttBufferSamples;
    this.sttBufferSamples = 0;

    const merged = this.mergeInt16(chunks);
    const startSec = this.sttWindowStartSec;
    const endSec = startSec + sampleCount / 16000;
    this.sttWindowStartSec = endSec;

    // Simple energy gate so silent spans do not invoke whisper-cli
    let energySum = 0;
    for (let i = 0; i < merged.length; i++) {
      const v = merged[i] / 32768;
      energySum += v * v;
    }
    const rms = Math.sqrt(energySum / Math.max(1, merged.length));
    if (rms < 0.004) return;

    this.sttInFlight = true;
    try {
      const ab = merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength) as ArrayBuffer;
      const res = await window.diarizerApi.transcribeLiveChunk({
        meetingId: this.meetingId,
        startSec,
        endSec,
        pcmBuffer: ab
      });
      if (res.text) {
        this.callbacks.onCaption({ startSec: res.startSec, endSec: res.endSec, text: res.text });
      }
    } catch (err) {
      this.callbacks.onError(err instanceof Error ? err.message : String(err));
    } finally {
      this.sttInFlight = false;
    }
  }

  async stop(): Promise<number> {
    this.stopped = true;
    if (this.flushTimer !== null) {
      window.clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flushDisk();

    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      await this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    return Number((this.totalRecordedSamples / 16000).toFixed(2));
  }
}

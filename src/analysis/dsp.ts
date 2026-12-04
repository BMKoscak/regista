// Audio features for match scanning: crowd loudness and referee-whistle likelihood, 20 values per second.

export const AUDIO_HOP = 0.05; // seconds between feature frames
const N = 2048; // FFT size

/** In-place radix-2 FFT on separate real and imaginary arrays. */
class FFT {
  private cos = new Float32Array(N / 2);
  private sin = new Float32Array(N / 2);
  private rev = new Uint16Array(N);
  constructor() {
    for (let i = 0; i < N / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / N);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / N);
    }
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }
  run(re: Float32Array, im: Float32Array) {
    for (let i = 0; i < N; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1;
      const step = N / size;
      for (let start = 0; start < N; start += size) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step];
          const s = this.sin[k * step];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * c - im[b] * s;
          const ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  }
}

export interface AudioFeatures {
  hop: number;
  /** Crowd-band level in dB (300 to 2000 Hz). */
  loud: Float32Array;
  /** 0..1: how much this frame looks like a referee's whistle (a strong narrow tone at 2.2 to 4.6 kHz). */
  whistle: Float32Array;
}

/** Streams mono samples in and produces one feature frame per hop. */
export class AudioAnalyser {
  private fft = new FFT();
  private win = new Float32Array(N);
  private buf: Float32Array;
  private fill = 0;
  /** Samples still to drop when the hop is longer than the FFT window. */
  private skip = 0;
  private re = new Float32Array(N);
  private im = new Float32Array(N);
  private hopSamples: number;
  private loud: number[] = [];
  private whistle: number[] = [];
  private bands: { crowd: [number, number]; whistle: [number, number]; total: [number, number] };

  constructor(public sampleRate: number) {
    for (let i = 0; i < N; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    this.hopSamples = Math.round(sampleRate * AUDIO_HOP);
    this.buf = new Float32Array(N + this.hopSamples * 4);
    const bin = (hz: number) => Math.max(1, Math.min(N / 2 - 1, Math.round((hz * N) / sampleRate)));
    this.bands = { crowd: [bin(300), bin(2000)], whistle: [bin(2200), bin(4600)], total: [bin(150), bin(8000)] };
  }

  push(mono: Float32Array) {
    let off = 0;
    if (this.skip) {
      const d = Math.min(this.skip, mono.length);
      this.skip -= d;
      off = d;
    }
    while (off < mono.length) {
      const take = Math.min(mono.length - off, this.buf.length - this.fill);
      this.buf.set(mono.subarray(off, off + take), this.fill);
      this.fill += take;
      off += take;
      while (this.fill >= N) {
        this.frame();
        if (this.hopSamples <= this.fill) {
          this.buf.copyWithin(0, this.hopSamples, this.fill);
          this.fill -= this.hopSamples;
        } else {
          // The next window starts after samples that have not arrived yet.
          this.skip = this.hopSamples - this.fill;
          this.fill = 0;
          const d = Math.min(this.skip, mono.length - off);
          this.skip -= d;
          off += d;
        }
      }
    }
  }

  private frame() {
    const { re, im } = this;
    for (let i = 0; i < N; i++) {
      re[i] = this.buf[i] * this.win[i];
      im[i] = 0;
    }
    this.fft.run(re, im);
    let crowd = 0;
    let total = 0;
    let wSum = 0;
    let wPeak = 0;
    let wCount = 0;
    const [c0, c1] = this.bands.crowd;
    const [w0, w1] = this.bands.whistle;
    const [t0, t1] = this.bands.total;
    for (let k = t0; k <= t1; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      total += p;
      if (k >= c0 && k <= c1) crowd += p;
      if (k >= w0 && k <= w1) {
        wSum += p;
        wCount++;
        // A whistle's tone spreads over a couple of bins; take the strongest 3-bin group.
        const p3 = p + (k > w0 ? re[k - 1] ** 2 + im[k - 1] ** 2 : 0) + (k < w1 ? re[k + 1] ** 2 + im[k + 1] ** 2 : 0);
        if (p3 > wPeak) wPeak = p3;
      }
    }
    this.loud.push(10 * Math.log10(crowd + 1e-9));
    const meanW = wSum / Math.max(1, wCount);
    const tonal = 10 * Math.log10((wPeak / 3 + 1e-12) / (meanW + 1e-12)); // dB above the band average
    const share = wSum / (total + 1e-12);
    // Crowd noise keeps about 15% of its energy in this band; a whistle pushes it past half.
    // The narrow-peak test helps separate a whistle from hiss, but share carries most of the weight.
    const toneScore = 1 / (1 + Math.exp(-(tonal - 6) / 1.5));
    const shareScore = Math.max(0, Math.min(1, (share - 0.2) / 0.3));
    this.whistle.push(total < 1e-6 ? 0 : shareScore * (0.55 + 0.45 * toneScore));
  }

  result(): AudioFeatures {
    return { hop: AUDIO_HOP, loud: Float32Array.from(this.loud), whistle: Float32Array.from(this.whistle) };
  }
}

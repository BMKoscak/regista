// Synthesised stadium audio for the demo match: crowd bed, swells, roars, whistles, ball strikes.
import { AudioCue } from './sim';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** RBJ band-pass biquad, applied in place. */
function bandpass(x: Float32Array, sr: number, f0: number, q: number) {
  const w0 = (2 * Math.PI * f0) / sr;
  const alpha = Math.sin(w0) / (2 * q);
  const b0 = alpha, b2 = -alpha;
  const a0 = 1 + alpha, a1 = -2 * Math.cos(w0), a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const y = (b0 * xi + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = xi; y2 = y1; y1 = y;
    x[i] = y;
  }
}

export function synthAudio(duration: number, cues: AudioCue[], sr = 48000): Float32Array[] {
  const n = Math.ceil(duration * sr);
  const L = new Float32Array(n);
  const R = new Float32Array(n);

  // Crowd envelope sampled at 100 Hz, then interpolated.
  const envN = Math.ceil(duration * 100) + 2;
  const murmur = new Float32Array(envN);
  const roar = new Float32Array(envN);
  const ooh = new Float32Array(envN);
  const er = rng(99);
  let drift = 0;
  for (let i = 0; i < envN; i++) {
    drift = drift * 0.995 + er() * 0.004;
    murmur[i] = 0.16 + drift + 0.02 * Math.sin(i / 70);
  }
  const at = (t: number) => Math.max(0, Math.min(envN - 1, Math.round(t * 100)));
  for (const c of cues) {
    if (c.type === 'swell') {
      // Anticipation in the two seconds before a shot.
      for (let k = -200; k < 0; k++) murmur[at(c.t + k / 100)] += 0.14 * (1 + k / 200) ** 2;
    }
    if (c.type === 'roar') {
      for (let k = 0; k < 700; k++) {
        const t = k / 100;
        const a = Math.min(1, t / 0.25) * Math.exp(-Math.max(0, t - 1.2) / 2.2);
        roar[at(c.t + t)] += 0.62 * a * c.amount;
      }
    }
    if (c.type === 'ooh') {
      for (let k = 0; k < 180; k++) {
        const t = k / 100;
        ooh[at(c.t + t)] += 0.4 * Math.sin(Math.PI * Math.min(1, t / 1.6)) * c.amount;
      }
    }
  }
  const lerpEnv = (e: Float32Array, i: number) => {
    const f = (i / sr) * 100;
    const k = Math.floor(f);
    const a = e[Math.min(envN - 1, k)];
    const b = e[Math.min(envN - 1, k + 1)];
    return a + (b - a) * (f - k);
  };

  for (const [ch, seed] of [[L, 11], [R, 23]] as const) {
    const r = rng(seed);
    const low = new Float32Array(n);
    const high = new Float32Array(n);
    const mid = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const w = r();
      low[i] = w;
      high[i] = w;
      mid[i] = r();
    }
    bandpass(low, sr, 520, 0.6);
    bandpass(high, sr, 1300, 0.7);
    bandpass(mid, sr, 380, 2.2);
    // Voices: slow amplitude flicker so the bed is not static noise.
    const flick = rng(seed * 3);
    let fl = 0;
    for (let i = 0; i < n; i++) {
      if (i % 480 === 0) fl = fl * 0.7 + flick() * 0.3;
      const m = lerpEnv(murmur, i);
      const ro = lerpEnv(roar, i);
      const oo = lerpEnv(ooh, i);
      const oohPitch = 1 + 0.3 * oo;
      ch[i] = low[i] * (m * (1 + fl * 0.5)) * 2.2 + high[i] * ro * 2.4 + mid[i] * oo * 3.2 * oohPitch;
    }
  }

  // One-shots.
  const add = (start: number, len: number, fn: (t: number) => number, pan = 0) => {
    const i0 = Math.floor(start * sr);
    for (let k = 0; k < len * sr; k++) {
      const i = i0 + k;
      if (i < 0 || i >= n) continue;
      const s = fn(k / sr);
      L[i] += s * (1 - pan);
      R[i] += s * (1 + pan);
    }
  };
  const nz = rng(5);
  for (const c of cues) {
    if (c.type === 'kick') {
      add(c.t, 0.12, (t) => (Math.sin(2 * Math.PI * 95 * t) * Math.exp(-t / 0.025) * 0.5 + nz() * Math.exp(-t / 0.008) * 0.25) * c.amount * 0.6);
    }
    if (c.type === 'whistle' || c.type === 'longWhistle') {
      // Half-time is the referee's three blasts: short, short, long.
      const blasts: [number, number][] = c.type === 'whistle' ? [[0, 0.34]] : [[0, 0.3], [0.42, 0.3], [0.84, 1.0]];
      for (const [at, len] of blasts) {
        add(c.t + at, len, (t) => {
          const env = Math.min(1, t / 0.012) * Math.min(1, (len - t) / 0.04);
          const trill = 0.55 + 0.45 * Math.sin(2 * Math.PI * 31 * t);
          const f = 2950 + 40 * Math.sin(2 * Math.PI * 31 * t);
          return Math.sin(2 * Math.PI * f * t) * env * trill * 0.18;
        }, -0.2);
      }
    }
    if (c.type === 'net') {
      add(c.t, 0.35, (t) => nz() * Math.exp(-t / 0.09) * 0.18);
    }
  }

  // Soft limiter.
  for (const ch of [L, R]) for (let i = 0; i < n; i++) ch[i] = Math.tanh(ch[i] * 1.1) * 0.85;
  return [L, R];
}

export function toWav(chs: Float32Array[], sr: number): ArrayBuffer {
  const n = chs[0].length;
  const nc = chs.length;
  const buf = new ArrayBuffer(44 + n * nc * 2);
  const dv = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  dv.setUint32(4, 36 + n * nc * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, nc, true);
  dv.setUint32(24, sr, true);
  dv.setUint32(28, sr * nc * 2, true);
  dv.setUint16(32, nc * 2, true);
  dv.setUint16(34, 16, true);
  w(36, 'data');
  dv.setUint32(40, n * nc * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nc; c++) {
      dv.setInt16(o, Math.max(-1, Math.min(1, chs[c][i])) * 32767, true);
      o += 2;
    }
  }
  return buf;
}

// The AI camera: a virtual camera operator that pans and zooms inside the picture to follow the play.
// The scan finds the players and the ball; this turns those positions into a calm, broadcast-like path.
import { MAX_BLOBS } from '../analysis/limits';

/** Where the play is over time, sampled every `step` seconds from `t0`. All values are fractions of the frame. */
export interface CameraTrack {
  t0: number;
  step: number;
  /** Centre of the play. */
  x: number[];
  y: number[];
  /** Half the frame width the play needs to stay in view. 0.5 means the whole width. */
  s: number[];
  /** Where the pitch starts from the top of the picture; above it there is only crowd. */
  top?: number[];
}

export type Shape = 'landscape' | 'vertical' | 'square';
export type CameraMode = 'full' | 'follow' | 'vertical';

/** A crop of the source picture, as fractions of its width and height. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL: Crop = { x: 0, y: 0, w: 1, h: 1 };

export const SHAPE_ASPECT: Record<Shape, number | null> = { landscape: null, vertical: 9 / 16, square: 1 };

/** The per-picture positions the camera needs, as the scan stores them. */
export interface FollowInput {
  step: number;
  t0: number;
  grass: Float32Array;
  cut: Float32Array;
  /** How fast the real camera turns, in frame widths per second. */
  pan: Float32Array;
  count: Uint8Array;
  bx: Float32Array;
  by: Float32Array;
  bh: Float32Array;
  ballX: Float32Array;
  ballY: Float32Array;
  top?: Float32Array;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * Where the play is in one picture: the ball when it is seen near the players, otherwise the
 * busiest group of players, which is nearly always where the ball is. Returns null for close-ups
 * and crowd shots, where the camera should rest.
 */
function focusAt(v: FollowInput, i: number, aspect: number) {
  const n = v.count[i];
  if (v.grass[i] < 0.3 || n < 3) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  const hs: number[] = [];
  for (let j = 0; j < n; j++) {
    const k = i * MAX_BLOBS + j;
    xs.push(v.bx[k]);
    ys.push(v.by[k] - v.bh[k] * 0.5);
    hs.push(v.bh[k]);
  }
  // Players this big mean the real camera is already close in: leave the picture as it is.
  const hMed = [...hs].sort((a, b) => a - b)[Math.floor(hs.length / 2)];
  if (hMed > 0.16) return { x: 0.5, y: 0.5, s: 0.5 };

  // Density of each player: how many team-mates and opponents stand close by.
  const sig = 0.12;
  const dens = xs.map((x, a) => {
    let d = 0;
    for (let b = 0; b < xs.length; b++) {
      const dx = xs[b] - x;
      const dy = (ys[b] - ys[a]) / aspect;
      d += Math.exp(-(dx * dx + dy * dy) / (2 * sig * sig));
    }
    return d;
  });
  let wx = 0;
  let wy = 0;
  let wsum = 0;
  dens.forEach((d, a) => {
    const w = d * d;
    wx += xs[a] * w;
    wy += ys[a] * w;
    wsum += w;
  });
  let fx = wx / wsum;
  let fy = wy / wsum;

  // The ball, if the strong detector saw it and it is near someone (a lone white dot is often a line or a spot).
  const bx = v.ballX[i];
  const by = v.ballY[i];
  if (bx >= 0) {
    const near = xs.some((x, a) => Math.abs(x - bx) < 0.08 && Math.abs(ys[a] - by) < 0.15);
    if (near) {
      fx = 0.65 * bx + 0.35 * fx;
      fy = 0.65 * by + 0.35 * fy;
    }
  }

  // How wide a view the play needs: the players around the focus, plus room to see the pass.
  const around = xs.map((x) => Math.abs(x - fx)).filter((d) => d < 0.24).sort((a, b) => a - b);
  const p75 = around.length ? around[Math.min(around.length - 1, Math.floor(around.length * 0.75))] : 0.15;
  const s = clamp(p75 * 1.3 + 0.07, 0.13, 0.5);
  return { x: fx, y: fy, s };
}

/** Gaussian smoothing that looks both ways, so the camera starts moving a moment before the play does. */
function gauss(a: Float64Array, sigma: number) {
  if (sigma < 0.3) return a.slice();
  const r = Math.ceil(sigma * 3);
  const w = Array.from({ length: r * 2 + 1 }, (_, k) => Math.exp(-((k - r) ** 2) / (2 * sigma * sigma)));
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let acc = 0;
    let ws = 0;
    for (let k = -r; k <= r; k++) {
      const j = i + k;
      if (j < 0 || j >= a.length) continue;
      acc += a[j] * w[k + r];
      ws += w[k + r];
    }
    out[i] = acc / ws;
  }
  return out;
}

/** Cap how fast a value may change per sample, both ways, so pans and zooms never snap. */
function limitSpeed(a: Float64Array, max: number) {
  for (let i = 1; i < a.length; i++) a[i] = clamp(a[i], a[i - 1] - max, a[i - 1] + max);
  for (let i = a.length - 2; i >= 0; i--) a[i] = clamp(a[i], a[i + 1] - max, a[i + 1] + max);
}

/** Turn scan positions into a smooth camera path. `aspect` is the source width over height. */
export function followTrack(v: FollowInput, aspect: number, n = v.count.length): CameraTrack {
  const raw = Array.from({ length: n }, (_, i) => focusAt(v, i, aspect));
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const s = new Float64Array(n);
  const top = new Float64Array(n);
  const out: CameraTrack = { t0: v.t0, step: v.step, x: [], y: [], s: [], top: [] };
  // Each shot between cuts is smoothed on its own; a cut lets the camera jump.
  let a = 0;
  while (a < n) {
    let b = a + 1;
    while (b < n && v.cut[b] <= 0.35) b++;
    // Fill pictures with nothing usable from their neighbours, resting wide where there is nothing at all.
    let last: { x: number; y: number; s: number } | null = null;
    for (let i = a; i < b; i++) if (raw[i]) last ??= raw[i];
    for (let i = a; i < b; i++) {
      if (raw[i]) last = raw[i];
      const f = raw[i] ?? last ?? { x: 0.5, y: 0.5, s: 0.5 };
      x[i] = f.x;
      y[i] = f.y;
      s[i] = f.s;
      top[i] = v.top && v.grass[i] >= 0.3 ? v.top[i] : 0;
    }
    // A camera fixed on a tripod sees the play bunch towards the middle while the ball runs ahead
    // of it towards goal, so a fixed shot pushes the focus outwards. A real camera that pans already
    // keeps the play near the middle and gets no push.
    const pans = Array.from(v.pan.subarray(a, b)).map(Math.abs).sort((p, q) => p - q);
    const panning = pans.length ? pans[Math.floor(pans.length / 2)] > 0.012 : false;
    if (!panning) for (let i = a; i < b; i++) x[i] = clamp(0.5 + (x[i] - 0.5) * 1.4, 0, 1);
    // Lead by a second: the camera starts moving with the play rather than after it.
    const lead = Math.round(1 / v.step);
    const seg = (arr: Float64Array, sigmaS: number, maxPerS: number, ahead: number) => {
      const part = gauss(arr.subarray(a, b), sigmaS / v.step);
      if (ahead) for (let i = 0; i < part.length; i++) part[i] = part[Math.min(part.length - 1, i + ahead)];
      limitSpeed(part, maxPerS * v.step);
      arr.set(part, a);
    };
    seg(x, 0.9, 0.3, lead);
    seg(y, 1.4, 0.18, lead);
    seg(s, 2.2, 0.09, 0);
    seg(top, 3, 0.1, 0);
    a = b;
  }
  const r3 = (q: number) => Math.round(q * 1000) / 1000;
  for (let i = 0; i < n; i++) {
    out.x.push(r3(x[i]));
    out.y.push(r3(y[i]));
    out.s.push(r3(s[i]));
    out.top!.push(r3(top[i]));
  }
  return out;
}

/** Catmull-Rom between samples, so the path is smooth between the scan's pictures too. */
function sample(arr: number[], f: number) {
  const n = arr.length;
  if (!n) return 0;
  const i = Math.floor(f);
  const u = f - i;
  const at = (k: number) => arr[clamp(k, 0, n - 1)];
  const p0 = at(i - 1);
  const p1 = at(i);
  const p2 = at(i + 1);
  const p3 = at(i + 2);
  return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
}

export function focusAtTime(tr: CameraTrack, t: number) {
  const f = (t - tr.t0) / tr.step;
  return { x: sample(tr.x, f), y: sample(tr.y, f), s: sample(tr.s, f), top: tr.top?.length ? sample(tr.top, f) : 0 };
}

/** How far in the camera may zoom without the picture going soft: more for sharper sources. */
export function maxZoom(srcHeight: number) {
  return clamp(srcHeight / 540, 1.6, 2.4);
}

/**
 * The part of the source to show at time `t` for an output of the given shape.
 * `srcAspect` is the source width over height. Without a track the crop sits in the centre.
 */
export function cropAt(tr: CameraTrack | null, t: number, shape: Shape, srcAspect: number, zmax: number): Crop {
  const f = tr ? focusAtTime(tr, t) : { x: 0.5, y: 0.5, s: 0.5, top: 0 };
  const out = SHAPE_ASPECT[shape] ?? srcAspect;
  // Room above the far touchline for the players on it; everything higher is crowd and sky.
  const sky = clamp(f.top - 0.06, 0, 0.6);
  let w: number;
  let h: number;
  if (shape === 'landscape') {
    // Zoom so the play fills the frame, never past what the source resolution allows.
    const z = clamp(0.5 / Math.max(0.01, f.s), 1, zmax);
    w = 1 / z;
    h = 1 / z;
  } else {
    // Narrow shapes are short of width, and every bit of height they drop costs width too. Measured on
    // the wide demo, cutting all of the crowd away loses the ball twice as often, so a vertical crop
    // keeps most of the height and drops only part of the stands; a square comes in as far as the play allows.
    const fullW = out / srcAspect; // crop width at full height
    const need = (2 * f.s * 0.85) / fullW; // crop height the play's width asks for, as a share of the full height
    h = clamp(Math.min(need, 1 - sky * 0.3), 1 / zmax, 1);
    w = h * fullW;
  }
  // Frame the play a little below the middle, and keep the stands out when the crop allows.
  const y = clamp(f.y - h * 0.55, Math.min(sky, 1 - h), 1 - h);
  return { x: clamp(f.x - w / 2, 0, 1 - w), y, w, h };
}

/** Blend two crops; used when the view eases between the full picture and the camera. */
export function mixCrop(a: Crop, b: Crop, k: number): Crop {
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k };
}

/** Pull the samples for one time range out of a longer track. */
export function sliceTrack(tr: CameraTrack, from: number, to: number): CameraTrack {
  const i0 = clamp(Math.floor((from - tr.t0) / tr.step) - 2, 0, tr.x.length);
  const i1 = clamp(Math.ceil((to - tr.t0) / tr.step) + 3, i0, tr.x.length);
  return { t0: tr.t0 + i0 * tr.step, step: tr.step, x: tr.x.slice(i0, i1), y: tr.y.slice(i0, i1), s: tr.s.slice(i0, i1), top: tr.top?.slice(i0, i1) };
}

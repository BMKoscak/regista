// Picture analysis that needs no model download: grass segmentation, player blobs, shirt-colour teams,
// camera pan and scene cuts. Works best on wide shots where players stand out against the pitch.

export const VW = 320; // analysis frame size
export const VH = 180;

export interface PlayerBlob {
  /** Centre x and feet y, normalised 0..1. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Mean shirt colour (upper part of the blob). */
  r: number;
  g: number;
  b: number;
  area: number;
}

export interface FrameAnalysis {
  /** Share of the frame that is grass. Wide match shots are mostly grass; close-ups and crowd shots are not. */
  grass: number;
  /** Average colour of the grass in this frame, to tell a green shirt from the pitch behind it. */
  grassRGB: [number, number, number];
  blobs: PlayerBlob[];
}

/** Reusable scratch memory so analysing thousands of frames does not churn the garbage collector. */
export class FrameScratch {
  mask: Uint8Array;
  labels: Int32Array;
  stack: Int32Array;
  constructor(w = VW, h = VH) {
    this.mask = new Uint8Array(w * h);
    this.labels = new Int32Array(w * h);
    this.stack = new Int32Array(w * h);
  }
}

const isGrass = (r: number, g: number, b: number) => g > 38 && g > r * 1.06 && g > b * 1.04 && g - Math.min(r, b) > 14;

export function analyseFrame(px: Uint8ClampedArray, s: FrameScratch, w = VW, h = VH): FrameAnalysis {
  const { mask, labels, stack } = s;
  let grassCount = 0;
  let gR = 0,
    gG = 0,
    gB = 0;
  // 0 = outside the pitch, 1 = grass, 2 = something on the pitch.
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    const gr = isGrass(px[p], px[p + 1], px[p + 2]);
    mask[i] = gr ? 1 : 0;
    if (gr) {
      grassCount++;
      gR += px[p];
      gG += px[p + 1];
      gB += px[p + 2];
    }
  }
  // Only things standing on the pitch count: between the first and last grass pixel of rows that are mostly grass.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let first = -1;
    let last = -1;
    let n = 0;
    for (let x = 0; x < w; x++) {
      if (mask[row + x] === 1) {
        if (first < 0) first = x;
        last = x;
        n++;
      }
    }
    const pitchRow = n > w * 0.3;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (mask[i] === 1) continue;
      mask[i] = pitchRow && x > first && x < last ? 2 : 0;
    }
  }
  // Connected components of on-pitch pixels.
  labels.fill(0);
  const blobs: PlayerBlob[] = [];
  let label = 0;
  for (let start = 0; start < w * h; start++) {
    if (mask[start] !== 2 || labels[start]) continue;
    label++;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = label;
    let minX = w,
      minY = h,
      maxX = 0,
      maxY = 0,
      area = 0;
    const members: number[] = [];
    while (sp) {
      const i = stack[--sp];
      members.push(i);
      area++;
      const x = i % w;
      const y = (i / w) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && mask[i - 1] === 2 && !labels[i - 1]) ((labels[i - 1] = label), (stack[sp++] = i - 1));
      if (x < w - 1 && mask[i + 1] === 2 && !labels[i + 1]) ((labels[i + 1] = label), (stack[sp++] = i + 1));
      if (y > 0 && mask[i - w] === 2 && !labels[i - w]) ((labels[i - w] = label), (stack[sp++] = i - w));
      if (y < h - 1 && mask[i + w] === 2 && !labels[i + w]) ((labels[i + w] = label), (stack[sp++] = i + w));
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    // Players are upright, compact and small; pitch lines are long and thin.
    if (area < 5 || area > w * h * 0.02) continue;
    if (bh < 4 || bh < bw * 0.55 || bh > h * 0.4) continue;
    if (area / (bw * bh) < 0.28) continue;
    // Shirt colour from the upper 55% of the blob, skipping very dark and very bright pixels (hair, socks, lines).
    let r = 0,
      g = 0,
      b = 0,
      n = 0;
    const cutY = minY + bh * 0.55;
    for (const i of members) {
      if (((i / w) | 0) > cutY) continue;
      const p = i * 4;
      const lum = px[p] * 0.3 + px[p + 1] * 0.59 + px[p + 2] * 0.11;
      if (lum < 25 || lum > 250) continue;
      r += px[p];
      g += px[p + 1];
      b += px[p + 2];
      n++;
    }
    if (!n) continue;
    blobs.push({ x: (minX + maxX + 1) / 2 / w, y: (maxY + 1) / h, w: bw / w, h: bh / h, r: r / n, g: g / n, b: b / n, area });
  }
  const gn = Math.max(1, grassCount);
  return { grass: grassCount / (w * h), grassRGB: [gR / gn, gG / gn, gB / gn], blobs };
}

// ------------------------------------------------------------------ teams

/** Colour distance in a rough perceptual space (YCbCr with chroma weighted up). */
function toFeat(r: number, g: number, b: number): [number, number, number] {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return [y * 0.6, cb * 1.6, cr * 1.6];
}

export interface TeamModel {
  /** Shirt colours of the two biggest groups, as RGB. */
  colors: [number, number, number][];
  centers: [number, number, number][];
  /** Share of sampled players in each group. */
  shares: number[];
}

/** k-means over shirt colours. The two biggest groups are the teams; the rest are referees, keepers and people on the touchline. */
export function learnTeams(samples: [number, number, number][], k = 5): TeamModel | null {
  if (samples.length < 30) return null;
  const pts = samples.map((c) => toFeat(...c));
  // Farthest-point initialisation, deterministic.
  const centers: [number, number, number][] = [pts[0]];
  while (centers.length < k) {
    let best = 0;
    let bestD = -1;
    for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 4000))) {
      const d = Math.min(...centers.map((c) => dist2(c, pts[i])));
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    centers.push([...pts[best]] as [number, number, number]);
  }
  const assign = new Int32Array(pts.length);
  for (let iter = 0; iter < 25; iter++) {
    for (let i = 0; i < pts.length; i++) assign[i] = nearest(centers, pts[i]);
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < pts.length; i++) {
      const s = sums[assign[i]];
      s[0] += pts[i][0];
      s[1] += pts[i][1];
      s[2] += pts[i][2];
      s[3]++;
    }
    sums.forEach((s, j) => {
      if (s[3]) centers[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
    });
  }
  const counts = centers.map(() => 0);
  for (let i = 0; i < assign.length; i++) counts[assign[i]]++;
  const order = counts
    .map((c, j) => [c, j])
    .sort((a, b) => b[0] - a[0])
    .map((x) => x[1]);
  const rgbOf = (j: number) => {
    const acc = [0, 0, 0, 0];
    samples.forEach((c, i) => {
      if (assign[i] === j) {
        acc[0] += c[0];
        acc[1] += c[1];
        acc[2] += c[2];
        acc[3]++;
      }
    });
    return [acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3]].map(Math.round) as [number, number, number];
  };
  const top = order.slice(0, 2);
  return {
    colors: top.map(rgbOf),
    centers: top.map((j) => centers[j]),
    shares: top.map((j) => counts[j] / pts.length),
  };
}

const dist2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const nearest = (cs: number[][], p: number[]) => {
  let best = 0;
  let bd = Infinity;
  cs.forEach((c, j) => {
    const d = dist2(c, p);
    if (d < bd) {
      bd = d;
      best = j;
    }
  });
  return best;
};

/** 0 or 1 for the two teams, or -1 when the colour fits neither well (referee, keeper, noise). */
export function teamOf(model: Pick<TeamModel, 'centers'>, r: number, g: number, b: number): number {
  const f = toFeat(r, g, b);
  const d0 = dist2(model.centers[0], f);
  const d1 = dist2(model.centers[1], f);
  const gap = dist2(model.centers[0], model.centers[1]);
  const best = d0 < d1 ? 0 : 1;
  return Math.min(d0, d1) < gap * 0.45 ? best : -1;
}

// ------------------------------------------------------------------ camera and cuts

export const GW = 80;
export const GH = 45;

/** Grey, downsampled copy used for pan estimation. */
export function toGrey(px: Uint8ClampedArray, out: Float32Array, w = VW, h = VH) {
  const sx = w / GW;
  const sy = h / GH;
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      let acc = 0;
      for (let dy = 0; dy < sy; dy++) {
        for (let dx = 0; dx < sx; dx++) {
          const p = (((y * sy + dy) | 0) * w + ((x * sx + dx) | 0)) * 4;
          acc += px[p] * 0.3 + px[p + 1] * 0.59 + px[p + 2] * 0.11;
        }
      }
      out[y * GW + x] = acc / (sx * sy);
    }
  }
  // Horizontal gradient: mowing stripes and lines move with the camera, flat colour does not help.
  for (let y = 0; y < GH; y++) {
    for (let x = GW - 1; x > 0; x--) out[y * GW + x] = out[y * GW + x] - out[y * GW + x - 1];
    out[y * GW] = 0;
  }
}

/**
 * Horizontal camera movement between two frames as a fraction of frame width (positive: camera turned right),
 * plus the leftover difference after aligning them, which rises when players move or the shot changes.
 */
export function estimatePan(prev: Float32Array, cur: Float32Array): { pan: number; residual: number } {
  const y0 = Math.floor(GH * 0.3); // skip the top: score bugs and stands
  const y1 = GH - 1;
  let best = 0;
  let bestErr = Infinity;
  for (let dx = -18; dx <= 18; dx++) {
    let err = 0;
    let n = 0;
    for (let y = y0; y < y1; y++) {
      const row = y * GW;
      const xs = Math.max(1, dx + 1);
      const xe = Math.min(GW, GW + dx);
      for (let x = xs; x < xe; x++) {
        err += Math.abs(cur[row + x - dx] - prev[row + x]);
        n++;
      }
    }
    err /= Math.max(1, n);
    if (err < bestErr) {
      bestErr = err;
      best = dx;
    }
  }
  // Content moving left (negative dx) means the camera turned right.
  return { pan: best / GW, residual: bestErr };
}

/** Colour histogram, 4 levels per channel. */
export function histogram(px: Uint8ClampedArray, out: Float32Array) {
  out.fill(0);
  const n = px.length / 4;
  for (let p = 0; p < px.length; p += 4) out[((px[p] >> 6) << 4) | ((px[p + 1] >> 6) << 2) | (px[p + 2] >> 6)]++;
  for (let i = 0; i < out.length; i++) out[i] /= n;
}

export function histDistance(a: Float32Array, b: Float32Array) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / 2; // 0 = same picture, 1 = nothing in common
}

// ------------------------------------------------------------------ detector helpers

/**
 * The rows of the picture that hold the pitch, from the last analyseFrame mask, as [top, bottom] fractions.
 * A wide shot from the stand shows the pitch in a strip under the crowd; players only stand in that strip.
 */
export function pitchRows(mask: Uint8Array, w = VW, h = VH): [number, number] {
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < h; y++) {
    let on = 0;
    for (let x = 0; x < w; x++) if (mask[y * w + x]) on++;
    if (on > w * 0.25) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  if (top < 0) return [0, 1];
  // Room above the far touchline for the players standing on it.
  return [Math.max(0, top / h - 0.07), Math.min(1, (bottom + 1) / h + 0.02)];
}

/** Share of pitch (grass or something standing on the pitch) under a point, from the last analyseFrame mask. */
export function pitchUnder(mask: Uint8Array, x: number, y: number, w = VW, h = VH): number {
  const cx = Math.round(x * w);
  const cy = Math.round(y * h);
  let on = 0;
  let all = 0;
  for (let yy = cy - 1; yy <= cy + 2; yy++)
    for (let xx = cx - 3; xx <= cx + 3; xx++) {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      all++;
      if (mask[yy * w + xx]) on++;
    }
  return all ? on / all : 0;
}

/** Mean shirt colour inside a person box: the chest area, skipping grass, skin-dark shadows and white lines. */
export function shirtColour(
  px: Uint8ClampedArray,
  W: number,
  H: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  grass: [number, number, number],
): [number, number, number] | null {
  const bh = y1 - y0;
  const bw = x1 - x0;
  const ya = Math.max(0, Math.floor((y0 + bh * 0.18) * H));
  const yb = Math.min(H - 1, Math.ceil((y0 + bh * 0.5) * H));
  const xa = Math.max(0, Math.floor((x0 + bw * 0.25) * W));
  const xb = Math.min(W - 1, Math.ceil((x1 - bw * 0.25) * W));
  let r = 0,
    g = 0,
    b = 0,
    n = 0;
  for (let yy = ya; yy <= yb; yy++)
    for (let xx = xa; xx <= xb; xx++) {
      const p = (yy * W + xx) * 4;
      const R = px[p],
        G = px[p + 1],
        B = px[p + 2];
      // Pitch showing between arms and body: close to this frame's grass colour.
      if (Math.abs(R - grass[0]) + Math.abs(G - grass[1]) + Math.abs(B - grass[2]) < 70) continue;
      const lum = R * 0.3 + G * 0.59 + B * 0.11;
      if (lum < 22) continue;
      r += R;
      g += G;
      b += B;
      n++;
    }
  return n >= 3 ? [r / n, g / n, b / n] : null;
}

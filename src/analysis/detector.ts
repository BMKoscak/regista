// Trained player and ball detector: YOLOX (Megvii, Apache-2.0) run with ONNX Runtime Web.
// Uses the graphics card through WebGPU when the browser has it, otherwise WebAssembly on the CPU.
// Works in a worker. The frame is cut into overlapping tiles so small, distant players and the ball
// are seen at close to their real size.
import * as ort from 'onnxruntime-web/webgpu';
// Bundled by Vite as a hashed asset; ONNX Runtime fetches it once and the browser caches it.
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

export const PERSON = 0;
export const BALL = 32;

export interface Det {
  /** Box corners, normalised to the frame. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  score: number;
  cls: typeof PERSON | typeof BALL;
}

export type DetectorTier = 'standard' | 'strong';

export interface DetectorSpec {
  model: string;
  size: number;
  /** Width the frame is decoded at before tiling. */
  frameWidth: number;
  cols: number;
  rows: number;
  /** Whether this tier is good enough to look for the ball. */
  ball: boolean;
  /** Most tiles per picture when the pitch is a thin strip and the tiles get smaller. */
  maxTiles: number;
}

export const TIERS: Record<DetectorTier, DetectorSpec> = {
  // Small download, quick on any computer: players, no ball.
  standard: { model: 'yolox_nano.onnx', size: 416, frameWidth: 960, cols: 2, rows: 1, ball: false, maxTiles: 4 },
  // Twelve times the network and six tiles at full resolution: players and the ball.
  strong: { model: 'yolox_s.onnx', size: 640, frameWidth: 1920, cols: 3, rows: 2, ball: true, maxTiles: 8 },
};

let configured = false;
function configure(base: string) {
  if (configured) return;
  configured = true;
  // Only the .wasm is fetched; the JavaScript glue is already bundled in.
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, base).href };
  // Threads need a cross-origin isolated page (the desktop app is; GitHub Pages cannot be).
  const iso = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated;
  ort.env.wasm.numThreads = iso ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
  ort.env.logLevel = 'error';
}

export class Detector {
  backend: 'webgpu' | 'wasm' = 'wasm';
  private input: Float32Array;
  private constructor(
    private session: ort.InferenceSession,
    public spec: DetectorSpec,
  ) {
    this.input = new Float32Array(3 * spec.size * spec.size);
  }

  /** `base` is the site root that holds models/ and ort/. */
  static async create(base: string, tier: DetectorTier): Promise<Detector> {
    configure(base);
    const spec = TIERS[tier];
    const res = await fetch(base + 'models/' + spec.model);
    if (!res.ok) throw new Error(`The detector model is missing (${spec.model}).`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const hasGpu = 'gpu' in navigator && !!(await (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null));
    if (hasGpu) {
      try {
        const s = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
        const d = new Detector(s, spec);
        d.backend = 'webgpu';
        return d;
      } catch {
        /* fall back to the CPU */
      }
    }
    const s = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return new Detector(s, spec);
  }

  /**
   * Tiles as [x, y, w, h] in pixels, overlapping by a little so nobody is cut in half. Only the rows
   * between `y0` and `y1` (fractions) are covered. When that is a thin strip, as in a wide shot from
   * the stand, the tiles get smaller and more numerous, so distant players are seen nearer full size.
   */
  tiles(w: number, h: number, y0 = 0, y1 = 1): [number, number, number, number][] {
    const top = Math.max(0, Math.floor(y0 * h));
    const rh = Math.max(1, Math.min(h, Math.ceil(y1 * h)) - top);
    const { cols: c0, rows: r0, maxTiles } = this.spec;
    const edge = Math.min(Math.max(w / c0, h / r0), rh);
    let cols = Math.max(c0, Math.ceil(w / edge - 0.15));
    let rows = Math.max(1, Math.ceil(rh / edge - 0.15));
    while (cols * rows > maxTiles) {
      if (rows > 1) rows--;
      else cols--;
    }
    const ox = cols > 1 ? Math.round(w * 0.06) : 0;
    const oy = rows > 1 ? Math.round(rh * 0.06) : 0;
    const tw = Math.min(w, Math.ceil(w / cols) + ox);
    const th = Math.min(rh, Math.ceil(rh / rows) + oy);
    const out: [number, number, number, number][] = [];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const x = Math.max(0, Math.min(w - tw, Math.round((c * w) / cols - ox / 2)));
        const y = Math.max(top, Math.min(top + rh - th, Math.round(top + (r * rh) / rows - oy / 2)));
        out.push([x, y, tw, th]);
      }
    return out;
  }

  /** Detect people and the ball in an RGBA frame, looking only between rows `y0` and `y1` (fractions). */
  async detect(px: Uint8ClampedArray, w: number, h: number, y0 = 0, y1 = 1): Promise<Det[]> {
    const all: Det[] = [];
    for (const t of this.tiles(w, h, y0, y1)) all.push(...(await this.runTile(px, w, h, t)));
    return nms(all, 0.45);
  }

  private async runTile(px: Uint8ClampedArray, W: number, H: number, [tx, ty, tw, th]: [number, number, number, number]): Promise<Det[]> {
    const S = this.spec.size;
    const r = Math.min(S / tw, S / th);
    const inp = this.input;
    inp.fill(114);
    const nw = Math.round(tw * r);
    const nh = Math.round(th * r);
    const plane = S * S;
    // Nearest-neighbour resize straight into the network's BGR planar layout.
    for (let y = 0; y < nh; y++) {
      const sy = Math.min(H - 1, ty + Math.floor(y / r));
      const row = sy * W;
      const o = y * S;
      for (let x = 0; x < nw; x++) {
        const p = (row + Math.min(W - 1, tx + Math.floor(x / r))) * 4;
        inp[o + x] = px[p + 2];
        inp[plane + o + x] = px[p + 1];
        inp[2 * plane + o + x] = px[p];
      }
    }
    const tensor = new ort.Tensor('float32', inp, [1, 3, S, S]);
    const res = await this.session.run({ images: tensor });
    const out = res[this.session.outputNames[0]].data as Float32Array;
    tensor.dispose?.();
    const dets: Det[] = [];
    let k = 0;
    for (const stride of [8, 16, 32]) {
      const g = S / stride;
      for (let gy = 0; gy < g; gy++)
        for (let gx = 0; gx < g; gx++, k++) {
          const o = k * 85;
          const obj = out[o + 4];
          if (obj < 0.05) continue;
          const sp = obj * out[o + 5 + PERSON];
          const sb = obj * out[o + 5 + BALL];
          let cls: Det['cls'];
          let score: number;
          if (sp >= 0.3 && sp >= sb) [cls, score] = [PERSON, sp];
          else if (this.spec.ball && sb >= 0.12) [cls, score] = [BALL, sb];
          else continue;
          const cx = (out[o] + gx) * stride;
          const cy = (out[o + 1] + gy) * stride;
          const bw = Math.exp(out[o + 2]) * stride;
          const bh = Math.exp(out[o + 3]) * stride;
          dets.push({
            x0: (tx + (cx - bw / 2) / r) / W,
            y0: (ty + (cy - bh / 2) / r) / H,
            x1: (tx + (cx + bw / 2) / r) / W,
            y1: (ty + (cy + bh / 2) / r) / H,
            score,
            cls,
          });
        }
    }
    return dets;
  }

  release() {
    this.session.release().catch(() => undefined);
  }
}

function iou(a: Det, b: Det) {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const i = ix * iy;
  const u = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - i;
  return u > 0 ? i / u : 0;
}

/** Non-maximum suppression per class. Also merges boxes split across a tile seam (one inside the other). */
function nms(dets: Det[], thr: number): Det[] {
  dets.sort((a, b) => b.score - a.score);
  const keep: Det[] = [];
  for (const d of dets) {
    if (keep.some((k) => k.cls === d.cls && (iou(k, d) > thr || contains(k, d)))) continue;
    keep.push(d);
  }
  return keep;
}

function contains(a: Det, b: Det) {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const area = (b.x1 - b.x0) * (b.y1 - b.y0);
  return area > 0 && (ix * iy) / area > 0.7;
}

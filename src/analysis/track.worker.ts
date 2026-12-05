// Follows one player through the video: decode frames forward, find the player blobs in each,
// and keep the one nearest to where the player should be, with the right shirt colour.
import { ALL_FORMATS, BlobSource, CanvasSink, Input, UrlSource } from 'mediabunny';
import { FrameScratch, VH, VW, analyseFrame, histDistance, histogram, pitchUnder, PlayerBlob, shirtColour } from './vision';
import { Detector, PERSON } from './detector';

export const TW = 640;
export const TH = 360;

export type TrackRequest = { source: Blob | string; start: number; end: number; step: number; at: [number, number]; base: string };
export type TrackMessage = { type: 'progress'; fraction: number } | { type: 'done'; pts: ([number, number] | null)[]; found: boolean } | { type: 'error'; message: string };

const post = (m: TrackMessage) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<TrackRequest>) => {
  try {
    post(await track(e.data));
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

const colourDist = (a: PlayerBlob, b: { r: number; g: number; b: number }) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

async function track(req: TrackRequest): Promise<TrackMessage> {
  const input = new Input({ formats: ALL_FORMATS, source: typeof req.source === 'string' ? new UrlSource(req.source) : new BlobSource(req.source) });
  const vt = await input.getPrimaryVideoTrack();
  if (!vt || !(await vt.canDecode())) throw new Error('This browser cannot decode the video for tracking.');
  // Keep the frame's shape so distances mean the same across and down.
  const aspect = vt.displayWidth / vt.displayHeight;
  // The trained detector finds players far more reliably than shapes; fall back to shapes without it.
  const det = await Detector.create(req.base, 'standard').catch(() => null);
  const w = det ? Math.min(det.spec.frameWidth, vt.displayWidth) : TW;
  const h = Math.round(w / aspect);
  const small = new OffscreenCanvas(VW, VH);
  const sctx = small.getContext('2d', { willReadFrequently: true })!;
  const smallScratch = new FrameScratch();
  const sink = new CanvasSink(vt, { width: w, height: h, fit: 'fill', poolSize: 1 });
  const scratch = new FrameScratch(w, h);
  const n = Math.max(1, Math.round((req.end - req.start) / req.step));
  const stamps = Array.from({ length: n }, (_, i) => req.start + i * req.step);
  const pts: ([number, number] | null)[] = [];
  let pos: [number, number] = req.at;
  let vel: [number, number] = [0, 0];
  let shirt: { r: number; g: number; b: number } | null = null;
  // The shirt colour is learnt from the first few clean sightings, then fixed, so a passing
  // opponent cannot slowly pull the tracker onto themselves.
  const firstLooks: PlayerBlob[] = [];
  let size = 0.03;
  let lostFor = 0;
  let prevHist: Float32Array<ArrayBuffer> | null = null;
  let hist: Float32Array<ArrayBuffer> = new Float32Array(64);
  let i = 0;
  for await (const wc of sink.canvasesAtTimestamps(stamps)) {
    if (!wc) {
      pts.push(null);
      i++;
      continue;
    }
    const ctx = (wc.canvas as OffscreenCanvas).getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    const px = ctx.getImageData(0, 0, w, h).data;
    histogram(px, hist);
    // A cut to another camera ends the track.
    if (prevHist && histDistance(prevHist, hist) > 0.35) break;
    [prevHist, hist] = [hist, prevHist ?? new Float32Array(64)];
    let fa: { grass: number; blobs: PlayerBlob[] };
    if (det) {
      sctx.drawImage(wc.canvas as OffscreenCanvas, 0, 0, VW, VH);
      const sfa = analyseFrame(sctx.getImageData(0, 0, VW, VH).data, smallScratch);
      const people = (await det.detect(px, w, h)).filter(
        (q) => q.cls === PERSON && q.y1 - q.y0 < 0.45 && pitchUnder(smallScratch.mask, (q.x0 + q.x1) / 2, Math.min(0.995, q.y1)) > 0.55,
      );
      const blobs: PlayerBlob[] = [];
      for (const q of people) {
        const c = shirtColour(px, w, h, q.x0, q.y0, q.x1, q.y1, sfa.grassRGB);
        if (c) blobs.push({ x: (q.x0 + q.x1) / 2, y: q.y1, w: q.x1 - q.x0, h: q.y1 - q.y0, r: c[0], g: c[1], b: c[2], area: 0 });
      }
      fa = { grass: sfa.grass, blobs };
    } else fa = analyseFrame(px, scratch, w, h);
    if (fa.grass < 0.3) break;
    const guess: [number, number] = [pos[0] + vel[0], pos[1] + vel[1]];
    // The gate widens while the player is hidden behind someone.
    const gate = Math.min(0.09, Math.max(0.035, size * 1.4) * (1 + lostFor * 0.35));
    let best: PlayerBlob | null = null;
    let bestScore = Infinity;
    for (const b of fa.blobs) {
      const d = Math.hypot((b.x - guess[0]) * aspect, b.y - guess[1]);
      if (d > gate) continue;
      const c = shirt ? colourDist(b, shirt) / 70 : 0;
      const score = d / gate + c;
      if (score < bestScore) {
        bestScore = score;
        best = b;
      }
    }
    // Two players overlapping make one wide blob with a mixed colour; skip those frames.
    const merged = best && best.w * aspect > size * 0.8 && pts.some(Boolean);
    if (best && !merged && (!shirt || colourDist(best, shirt) < 75)) {
      const np: [number, number] = [best.x, best.y];
      if (pts.some(Boolean)) vel = [vel[0] * 0.5 + (np[0] - pos[0]) * 0.5, vel[1] * 0.5 + (np[1] - pos[1]) * 0.5];
      pos = np;
      if (firstLooks.length < 5) {
        firstLooks.push(best);
        const m = (k: 'r' | 'g' | 'b') => firstLooks.map((x) => x[k]).sort((a, b) => a - b)[Math.floor(firstLooks.length / 2)];
        shirt = { r: m('r'), g: m('g'), b: m('b') };
      }
      size = pts.some(Boolean) ? size * 0.7 + best.h * 0.3 : best.h;
      lostFor = 0;
      pts.push([Math.round(pos[0] * 10000) / 10000, Math.round(pos[1] * 10000) / 10000]);
    } else {
      // Hidden: carry on along the last direction for a moment.
      lostFor++;
      pos = guess;
      vel = [vel[0] * 0.8, vel[1] * 0.8];
      pts.push(null);
      if (lostFor * req.step > 1.2) break;
    }
    i++;
    if (i % 4 === 0) post({ type: 'progress', fraction: i / n });
    if (i >= n) break;
  }
  input.dispose();
  det?.release();
  // Trim the lost tail.
  while (pts.length && pts[pts.length - 1] === null) pts.pop();
  return { type: 'done', pts, found: pts.some(Boolean) };
}

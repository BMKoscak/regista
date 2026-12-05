// Scans a whole match off the main thread: sound first (fast), then the picture.
import { ALL_FORMATS, AudioSampleSink, BlobSource, CanvasSink, Input, UrlSource } from 'mediabunny';
import { AudioAnalyser, AudioFeatures } from './dsp';
import { FrameScratch, GH, GW, VH, VW, analyseFrame, estimatePan, histDistance, histogram, learnTeams, pitchRows, pitchUnder, shirtColour, teamOf, toGrey } from './vision';
import { BALL, Detector, DetectorTier, PERSON, TIERS } from './detector';

import { MAX_BLOBS } from './limits';
export { MAX_BLOBS };

export interface VideoFeatures {
  step: number;
  t0: number;
  grass: Float32Array;
  cut: Float32Array;
  /** Camera turn per second, as a fraction of frame width. Positive: turning right. */
  pan: Float32Array;
  residual: Float32Array;
  count: Uint8Array;
  /** MAX_BLOBS entries per sample: centre x, feet y and height of each player, normalised. */
  bx: Float32Array;
  by: Float32Array;
  bh: Float32Array;
  team: Int8Array;
  /** Ball position per sample, or -1 when it was not seen. Only the strong detector looks for it. */
  ballX: Float32Array;
  ballY: Float32Array;
  /** Top of the pitch in each picture (0 when the grass reaches the top), so the AI camera can leave out the stands. */
  top: Float32Array;
  /** Which player finder ran: the trained detector, or shape rules as a fallback. */
  finder: DetectorTier | 'shapes';
  backend: string;
}

export interface ScanResult {
  audio: AudioFeatures | null;
  video: VideoFeatures | null;
  teams: { colors: [number, number, number][]; centers: [number, number, number][]; shares: number[] } | null;
  duration: number;
}

export type ScanRequest = {
  type: 'scan';
  source: Blob | string;
  step: number;
  audio: boolean;
  video: boolean;
  tier: DetectorTier | null;
  base: string;
  /** Look only at these moments instead of the whole video, e.g. inside the clips of a reel. */
  stamps?: number[];
};
export type ScanMessage =
  | { type: 'progress'; stage: 'sound' | 'picture' | 'teams' | 'model'; fraction: number; backend?: string }
  | { type: 'done'; result: ScanResult }
  | { type: 'error'; message: string };

const post = (m: ScanMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
let cancelled = false;

self.onmessage = async (e: MessageEvent<ScanRequest | { type: 'cancel' }>) => {
  if (e.data.type === 'cancel') {
    cancelled = true;
    return;
  }
  cancelled = false;
  try {
    const result = await scan(e.data);
    if (!result) return;
    const transfer: Transferable[] = [];
    if (result.audio) transfer.push(result.audio.loud.buffer, result.audio.whistle.buffer);
    if (result.video) {
      const v = result.video;
      transfer.push(
        v.grass.buffer,
        v.cut.buffer,
        v.pan.buffer,
        v.residual.buffer,
        v.count.buffer,
        v.bx.buffer,
        v.by.buffer,
        v.bh.buffer,
        v.team.buffer,
        v.ballX.buffer,
        v.ballY.buffer,
        v.top.buffer,
      );
    }
    post({ type: 'done', result }, transfer);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) });
  }
};

async function scan(req: ScanRequest): Promise<ScanResult | null> {
  const input = new Input({ source: typeof req.source === 'string' ? new UrlSource(req.source) : new BlobSource(req.source), formats: ALL_FORMATS });
  const duration = await input.computeDuration();
  let audio: AudioFeatures | null = null;
  let video: VideoFeatures | null = null;
  let teams: ScanResult['teams'] = null;

  // ---------------------------------------------------------------- sound
  const aTrack = req.audio ? await input.getPrimaryAudioTrack() : null;
  if (aTrack && (await aTrack.canDecode())) {
    const sr = await aTrack.getSampleRate();
    const an = new AudioAnalyser(sr);
    const sink = new AudioSampleSink(aTrack);
    let planes: Float32Array[] = [];
    let mono = new Float32Array(0);
    let lastReport = 0;
    for await (const s of sink.samples()) {
      if (cancelled) {
        s.close();
        input.dispose();
        return null;
      }
      const n = s.numberOfFrames;
      const ch = Math.min(2, s.numberOfChannels);
      if (planes.length !== ch || planes[0].length < n) planes = Array.from({ length: ch }, () => new Float32Array(n));
      if (mono.length < n) mono = new Float32Array(n);
      for (let c = 0; c < ch; c++) s.copyTo(planes[c], { planeIndex: c, format: 'f32-planar', frameCount: n });
      for (let i = 0; i < n; i++) {
        let v = 0;
        for (let c = 0; c < ch; c++) v += planes[c][i];
        mono[i] = v / ch;
      }
      an.push(mono.subarray(0, n));
      if (s.timestamp - lastReport > 5) {
        lastReport = s.timestamp;
        post({ type: 'progress', stage: 'sound', fraction: Math.min(1, s.timestamp / duration) });
      }
      s.close();
    }
    audio = an.result();
  }

  // ---------------------------------------------------------------- picture
  const vTrack = req.video ? await input.getPrimaryVideoTrack() : null;
  if (vTrack && (await vTrack.canDecode())) {
    let det: Detector | null = null;
    if (req.tier) {
      post({ type: 'progress', stage: 'model', fraction: 0 });
      try {
        det = await Detector.create(req.base, req.tier);
      } catch {
        det = null; // the shape rules below still work
      }
    }
    const step = req.step;
    const stamps = req.stamps?.length ? req.stamps : Array.from({ length: Math.max(1, Math.floor(duration / step)) }, (_, i) => step / 2 + i * step);
    const n = stamps.length;
    const v: VideoFeatures = {
      step,
      t0: stamps[0],
      grass: new Float32Array(n),
      cut: new Float32Array(n),
      pan: new Float32Array(n),
      residual: new Float32Array(n),
      count: new Uint8Array(n),
      bx: new Float32Array(n * MAX_BLOBS),
      by: new Float32Array(n * MAX_BLOBS),
      bh: new Float32Array(n * MAX_BLOBS),
      team: new Int8Array(n * MAX_BLOBS).fill(-1),
      ballX: new Float32Array(n).fill(-1),
      ballY: new Float32Array(n).fill(-1),
      top: new Float32Array(n),
      finder: det ? (req.tier as DetectorTier) : 'shapes',
      backend: det ? det.backend : 'none',
    };
    post({ type: 'progress', stage: 'picture', fraction: 0, backend: v.backend });
    const colors = new Uint8Array(n * MAX_BLOBS * 3);
    const aspect = vTrack.displayWidth / vTrack.displayHeight;
    // The strong tier enlarges smaller videos too: the ball is only a few pixels across in 720p.
    const FW = det ? (req.tier === 'strong' ? TIERS.strong.frameWidth : Math.min(TIERS[req.tier!].frameWidth, vTrack.displayWidth)) : VW;
    const FH = det ? Math.round(FW / aspect) : VH;
    const sink = new CanvasSink(vTrack, { width: FW, height: FH, fit: 'fill', poolSize: 1 });
    const small = det ? new OffscreenCanvas(VW, VH) : null;
    const sctx = small?.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | undefined;
    const scratch = new FrameScratch();
    let prevGrey = new Float32Array(GW * GH);
    let grey = new Float32Array(GW * GH);
    let prevHist = new Float32Array(64);
    let hist = new Float32Array(64);
    let i = 0;
    for await (const wc of sink.canvasesAtTimestamps(stamps)) {
      if (cancelled) {
        det?.release();
        input.dispose();
        return null;
      }
      if (wc) {
        const canvas = wc.canvas as OffscreenCanvas;
        const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
        let px: Uint8ClampedArray;
        if (sctx) {
          sctx.drawImage(canvas, 0, 0, VW, VH);
          px = sctx.getImageData(0, 0, VW, VH).data;
        } else px = ctx.getImageData(0, 0, VW, VH).data;
        const fa = analyseFrame(px, scratch);
        v.grass[i] = fa.grass;
        v.top[i] = Math.min(0.9, pitchRows(scratch.mask)[0] + 0.07);
        toGrey(px, grey);
        histogram(px, hist);
        if (i > 0) {
          const pr = estimatePan(prevGrey, grey);
          v.pan[i] = pr.pan / step;
          v.residual[i] = pr.residual;
          v.cut[i] = histDistance(prevHist, hist);
        }
        if (det && fa.grass > 0.25) {
          // The trained detector: people standing on the pitch, and the ball.
          const big = ctx.getImageData(0, 0, FW, FH).data;
          const [py0, py1] = pitchRows(scratch.mask);
          const found = await det.detect(big, FW, FH, py0, py1);
          const people = found
            .filter((d) => d.cls === PERSON && d.y1 - d.y0 < 0.45 && pitchUnder(scratch.mask, (d.x0 + d.x1) / 2, Math.min(0.995, d.y1)) > 0.55)
            .sort((a, b) => b.score - a.score)
            .slice(0, MAX_BLOBS);
          let j = 0;
          for (const d of people) {
            const c = shirtColour(big, FW, FH, d.x0, d.y0, d.x1, d.y1, fa.grassRGB);
            if (!c) continue;
            const k = i * MAX_BLOBS + j++;
            v.bx[k] = (d.x0 + d.x1) / 2;
            v.by[k] = d.y1;
            v.bh[k] = d.y1 - d.y0;
            colors[k * 3] = c[0];
            colors[k * 3 + 1] = c[1];
            colors[k * 3 + 2] = c[2];
          }
          v.count[i] = j;
          const ball = found
            .filter((d) => d.cls === BALL && d.x1 - d.x0 < 0.03 && pitchUnder(scratch.mask, (d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2) > 0.3)
            .sort((a, b) => b.score - a.score)[0];
          if (ball) {
            v.ballX[i] = (ball.x0 + ball.x1) / 2;
            v.ballY[i] = (ball.y0 + ball.y1) / 2;
          }
        } else if (!det) {
          const blobs = fa.blobs.sort((a, b) => b.area - a.area).slice(0, MAX_BLOBS);
          v.count[i] = blobs.length;
          blobs.forEach((b, j) => {
            const k = i * MAX_BLOBS + j;
            v.bx[k] = b.x;
            v.by[k] = b.y;
            v.bh[k] = b.h;
            colors[k * 3] = b.r;
            colors[k * 3 + 1] = b.g;
            colors[k * 3 + 2] = b.b;
          });
        }
        [prevGrey, grey] = [grey, prevGrey];
        [prevHist, hist] = [hist, prevHist];
      }
      i++;
      if (i % (det ? 4 : 20) === 0) post({ type: 'progress', stage: 'picture', fraction: i / n, backend: v.backend });
      if (i >= n) break;
    }
    det?.release();

    // Learn the two shirt colours from wide shots, then label every player.
    post({ type: 'progress', stage: 'teams', fraction: 0 });
    const samples: [number, number, number][] = [];
    const every = Math.max(1, Math.floor(n / 1500));
    for (let s = 0; s < n; s += every) {
      if (v.grass[s] < 0.4) continue;
      for (let j = 0; j < v.count[s]; j++) {
        const k = s * MAX_BLOBS + j;
        samples.push([colors[k * 3], colors[k * 3 + 1], colors[k * 3 + 2]]);
      }
    }
    const model = learnTeams(samples.slice(0, 20000));
    if (model) {
      teams = model;
      for (let s = 0; s < n; s++) {
        for (let j = 0; j < v.count[s]; j++) {
          const k = s * MAX_BLOBS + j;
          v.team[k] = teamOf(model, colors[k * 3], colors[k * 3 + 1], colors[k * 3 + 2]);
        }
      }
    }
    video = v;
  }
  input.dispose();
  return { audio, video, teams, duration };
}

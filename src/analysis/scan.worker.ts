// Scans a whole match off the main thread: sound first (fast), then the picture.
import { ALL_FORMATS, AudioSampleSink, BlobSource, CanvasSink, Input, UrlSource } from 'mediabunny';
import { AudioAnalyser, AudioFeatures } from './dsp';
import { FrameScratch, GH, GW, VH, VW, analyseFrame, estimatePan, histDistance, histogram, learnTeams, teamOf, toGrey } from './vision';

export const MAX_BLOBS = 40;

export interface VideoFeatures {
  step: number;
  t0: number;
  grass: Float32Array;
  cut: Float32Array;
  /** Camera turn per second, as a fraction of frame width. Positive: turning right. */
  pan: Float32Array;
  residual: Float32Array;
  count: Uint8Array;
  /** MAX_BLOBS entries per sample. */
  bx: Float32Array;
  by: Float32Array;
  team: Int8Array;
}

export interface ScanResult {
  audio: AudioFeatures | null;
  video: VideoFeatures | null;
  teams: { colors: [number, number, number][]; centers: [number, number, number][]; shares: number[] } | null;
  duration: number;
}

export type ScanRequest = { type: 'scan'; source: Blob | string; step: number; audio: boolean; video: boolean };
export type ScanMessage = { type: 'progress'; stage: 'sound' | 'picture' | 'teams'; fraction: number } | { type: 'done'; result: ScanResult } | { type: 'error'; message: string };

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
      transfer.push(v.grass.buffer, v.cut.buffer, v.pan.buffer, v.residual.buffer, v.count.buffer, v.bx.buffer, v.by.buffer, v.team.buffer);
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
    const step = req.step;
    const n = Math.max(1, Math.floor(duration / step));
    const v: VideoFeatures = {
      step,
      t0: step / 2,
      grass: new Float32Array(n),
      cut: new Float32Array(n),
      pan: new Float32Array(n),
      residual: new Float32Array(n),
      count: new Uint8Array(n),
      bx: new Float32Array(n * MAX_BLOBS),
      by: new Float32Array(n * MAX_BLOBS),
      team: new Int8Array(n * MAX_BLOBS).fill(-1),
    };
    const colors = new Uint8Array(n * MAX_BLOBS * 3);
    const sink = new CanvasSink(vTrack, { width: VW, height: VH, fit: 'fill', poolSize: 1 });
    const scratch = new FrameScratch();
    let prevGrey = new Float32Array(GW * GH);
    let grey = new Float32Array(GW * GH);
    let prevHist = new Float32Array(64);
    let hist = new Float32Array(64);
    const stamps = Array.from({ length: n }, (_, i) => v.t0 + i * step);
    let i = 0;
    for await (const wc of sink.canvasesAtTimestamps(stamps)) {
      if (cancelled) {
        input.dispose();
        return null;
      }
      if (wc) {
        const ctx = (wc.canvas as OffscreenCanvas).getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
        const px = ctx.getImageData(0, 0, VW, VH).data;
        const fa = analyseFrame(px, scratch);
        v.grass[i] = fa.grass;
        toGrey(px, grey);
        histogram(px, hist);
        if (i > 0) {
          const pr = estimatePan(prevGrey, grey);
          v.pan[i] = pr.pan / step;
          v.residual[i] = pr.residual;
          v.cut[i] = histDistance(prevHist, hist);
        }
        const blobs = fa.blobs.sort((a, b) => b.area - a.area).slice(0, MAX_BLOBS);
        v.count[i] = blobs.length;
        blobs.forEach((b, j) => {
          const k = i * MAX_BLOBS + j;
          v.bx[k] = b.x;
          v.by[k] = b.y;
          colors[k * 3] = b.r;
          colors[k * 3 + 1] = b.g;
          colors[k * 3 + 2] = b.b;
        });
        [prevGrey, grey] = [grey, prevGrey];
        [prevHist, hist] = [hist, prevHist];
      }
      i++;
      if (i % 20 === 0) post({ type: 'progress', stage: 'picture', fraction: i / n });
      if (i >= n) break;
    }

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

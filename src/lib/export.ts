// Highlight reel export: decode only the frames each clip needs, draw captions and telestration,
// encode with WebCodecs through Mediabunny. Everything happens on this machine.
import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output,
  QUALITY_HIGH, UrlSource, WebMOutputFormat, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec,
} from 'mediabunny';
import { renderDrawings } from './draw';
import { renderTrackers } from './track';
import { playerLabel, reelPlan, telesInRange, END_S, TITLE_S } from './clips';
import { minuteLabel } from './time';
import { MatchEvent, Project } from './types';
import { CameraTrack, Crop, cropAt, FULL, followTrack, maxZoom, Shape, sliceTrack } from './camera';
import { MAX_BLOBS } from '../analysis/limits';
import type { DetectorTier } from '../analysis/detector';

export interface ReelOptions {
  events: MatchEvent[];
  title: string;
  /** Output size: the height of a landscape reel, the width of a vertical or square one. Capped at the source height. */
  height: number;
  /** Landscape keeps the source shape; vertical (9:16) and square crop it for phones and socials. */
  shape: Shape;
  /** Full picture, or the AI camera panning and zooming with the play. */
  camera: 'full' | 'follow';
  /** Detector for the AI camera's close look at each clip; null skips it and uses the match scan. */
  tier: DetectorTier | null;
  /** Site root that holds the detector models. */
  base: string;
  titleCard: boolean;
  captions: boolean;
  holdDrawings: boolean;
  fades: boolean;
  endCard: boolean;
  onProgress: (fraction: number, label: string) => void;
  signal: AbortSignal;
}

export interface ReelResult {
  blob: Blob;
  ext: string;
  videoCodec: string;
  audioCodec: string | null;
  duration: number;
}

const FADE_FRAMES = 6;

async function fonts() {
  await Promise.all(['600 40px "Barlow Condensed"', '700 40px "Barlow Condensed"', '500 20px Barlow'].map((f) => document.fonts.load(f).catch(() => undefined)));
}

function easeOut(x: number) {
  return 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
}

export async function exportReel(p: Project, source: Blob | string, o: ReelOptions): Promise<ReelResult> {
  await fonts();
  const input = new Input({ source: typeof source === 'string' ? new UrlSource(source) : new BlobSource(source), formats: ALL_FORMATS });
  const vTrack = await input.getPrimaryVideoTrack();
  if (!vTrack) throw new Error('The video has no picture track.');
  if (!(await vTrack.canDecode())) throw new Error('This browser cannot decode the match video. Try Chrome or Edge, or convert the video to H.264 MP4.');
  const aTrack = await input.getPrimaryAudioTrack();
  const audioOk = !!aTrack && (await aTrack.canDecode());

  const srcW = await vTrack.getDisplayWidth();
  const srcH = await vTrack.getDisplayHeight();
  const srcAspect = srcW / srcH;
  const short = Math.min(o.height, srcH) & ~1;
  const W = o.shape === 'landscape' ? Math.round((srcAspect * short) / 2) * 2 : short;
  const H = o.shape === 'vertical' ? Math.round((short * 16) / 9 / 2) * 2 : short;
  // Cropping needs the source at full size; the plain landscape reel can decode straight to the output size.
  const cropping = o.shape !== 'landscape' || o.camera === 'follow';
  const DW = cropping ? Math.min(srcW, 2560) & ~1 : W;
  const DH = cropping ? Math.round(DW / srcAspect / 2) * 2 : H;
  const zmax = maxZoom(srcH);
  const fps = Math.min(60, p.video?.fps ?? 25);
  const sr = audioOk ? await aTrack!.getSampleRate() : 48000;
  const channels = audioOk ? Math.min(2, await aTrack!.getNumberOfChannels()) : 2;

  // Prefer MP4/H.264 (plays everywhere, uploads to WhatsApp and YouTube). Fall back to WebM.
  let format: Mp4OutputFormat | WebMOutputFormat = new Mp4OutputFormat({ fastStart: 'in-memory' });
  let vCodec = await getFirstEncodableVideoCodec(format.getSupportedVideoCodecs().filter((c) => c === 'avc' || c === 'hevc'), { width: W, height: H, frameRate: fps });
  if (!vCodec) {
    format = new WebMOutputFormat();
    vCodec = await getFirstEncodableVideoCodec(format.getSupportedVideoCodecs(), { width: W, height: H, frameRate: fps });
  }
  if (!vCodec) throw new Error('This browser cannot encode video. Try a recent Chrome, Edge or Firefox.');
  const aCodec = audioOk ? await getFirstEncodableAudioCodec(format.getSupportedAudioCodecs(), { numberOfChannels: channels, sampleRate: sr }) : null;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const freeze = document.createElement('canvas');
  freeze.width = W;
  freeze.height = H;
  const fctx = freeze.getContext('2d')!;

  const output = new Output({ format, target: new BufferTarget() });
  const vSource = new CanvasSource(canvas, { codec: vCodec, bitrate: QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(vSource, { frameRate: fps });
  const aSource = aCodec ? new AudioBufferSource({ codec: aCodec, bitrate: QUALITY_HIGH }) : null;
  if (aSource) output.addAudioTrack(aSource);
  await output.start();

  const sink = new CanvasSink(vTrack, { width: DW, height: DH, fit: cropping ? 'fill' : 'contain', poolSize: 2 });
  const aSink = audioOk ? new AudioBufferSink(aTrack!) : null;

  // The AI camera takes a closer look at each clip first, then the picture is cropped frame by frame.
  const cams = o.camera === 'follow' ? await followClips(p, source, o, srcAspect) : new Map<string, CameraTrack | null>();
  const camShare = o.camera === 'follow' ? 0.25 : 0;
  const cropFor = (e: MatchEvent, t: number): Crop => (cropping ? cropAt(cams.get(e.id) ?? null, t, o.shape, srcAspect, zmax) : FULL);
  /** Draw something in source coordinates (drawings, followed players) so it lines up with the crop. */
  const inCrop = (c: Crop, draw: (fw: number, fh: number) => void) => {
    const fw = W / c.w;
    const fh = H / c.h;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, -c.x * fw, -c.y * fh);
    draw(fw, fh);
    ctx.restore();
  };

  const total = Math.max(1, Math.round(reelPlan(p, o.events, o) * fps));
  let frame = 0;
  const addFrame = async () => {
    if (o.signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    await vSource.add(frame / fps, 1 / fps);
    frame++;
    if (frame % 5 === 0) o.onProgress(Math.min(0.995, camShare + (1 - camShare) * (frame / total)), 'Encoding');
  };
  const silence = async (seconds: number) => {
    if (!aSource) return;
    const len = Math.max(1, Math.round(seconds * sr));
    await aSource.add(new AudioBuffer({ length: len, numberOfChannels: channels, sampleRate: sr }));
  };
  const audioRange = async (a: number, b: number, fadeIn: boolean, fadeOut: boolean) => {
    if (!aSource || !aSink) return;
    const len = Math.max(1, Math.round((b - a) * sr));
    const out = new AudioBuffer({ length: len, numberOfChannels: channels, sampleRate: sr });
    for await (const wb of aSink.buffers(a, b)) {
      const off = Math.round((wb.timestamp - a) * sr);
      for (let c = 0; c < channels; c++) {
        const src = wb.buffer.getChannelData(Math.min(c, wb.buffer.numberOfChannels - 1));
        const dst = out.getChannelData(c);
        const from = Math.max(0, -off);
        const to = Math.min(src.length, len - off);
        if (to > from) dst.set(src.subarray(from, to), off + from);
      }
    }
    const fadeLen = Math.min(len, Math.round((FADE_FRAMES / fps) * sr));
    for (let c = 0; c < channels; c++) {
      const d = out.getChannelData(c);
      if (fadeIn) for (let i = 0; i < fadeLen; i++) d[i] *= i / fadeLen;
      if (fadeOut) for (let i = 0; i < fadeLen; i++) d[len - 1 - i] *= i / fadeLen;
    }
    await aSource.add(out);
  };

  try {
    if (o.titleCard) {
      const n = Math.round(TITLE_S * fps);
      for (let k = 0; k < n; k++) {
        drawTitleCard(ctx, W, H, p, o, k / fps);
        await addFrame();
      }
      await silence(n / fps);
    }

    for (let ci = 0; ci < o.events.length; ci++) {
      const e = o.events[ci];
      const n = Math.max(1, Math.round((e.end - e.start) * fps));
      const teles = o.holdDrawings ? telesInRange(p, e.start, e.end) : [];
      const holdAt = new Map(teles.map((t) => [Math.min(n - 1, Math.max(0, Math.round((t.time - e.start) * fps))), t]));
      const stamps = Array.from({ length: n }, (_, k) => e.start + (k + 0.5) / fps);
      let k = 0;
      let audioFrom = 0; // frame index where the current audio segment starts
      for await (const wc of sink.canvasesAtTimestamps(stamps)) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, H);
        const c = cropFor(e, stamps[k]);
        if (wc) {
          if (cropping) ctx.drawImage(wc.canvas, c.x * DW, c.y * DH, c.w * DW, c.h * DH, 0, 0, W, H);
          else ctx.drawImage(wc.canvas, 0, 0);
        }
        inCrop(c, (fw, fh) => renderTrackers(ctx, p.trackers, stamps[k], fw, fh));
        const fade = o.fades ? Math.min(1, (k + 1) / FADE_FRAMES, (n - k) / FADE_FRAMES) : 1;
        if (o.captions) drawCaption(ctx, W, H, p, e, k / fps, o.title);
        if (fade < 1) {
          ctx.fillStyle = `rgba(0,0,0,${1 - fade})`;
          ctx.fillRect(0, 0, W, H);
        }
        await addFrame();
        const tl = holdAt.get(k);
        if (tl) {
          fctx.drawImage(canvas, 0, 0);
          await audioRange(e.start + audioFrom / fps, e.start + (k + 1) / fps, audioFrom === 0 && o.fades, false);
          audioFrom = k + 1;
          const hn = Math.round(tl.hold * fps);
          for (let h = 0; h < hn; h++) {
            ctx.drawImage(freeze, 0, 0);
            inCrop(c, (fw, fh) => renderDrawings(ctx, tl.drawings, fw, fh, { progress: Math.min(1, h / (0.9 * fps)) }));
            await addFrame();
          }
          await silence(hn / fps);
        }
        k++;
        if (k >= n) break;
      }
      await audioRange(e.start + audioFrom / fps, e.start + n / fps, audioFrom === 0 && o.fades, o.fades);
      o.onProgress(Math.min(0.995, camShare + (1 - camShare) * (frame / total)), `Clip ${ci + 1} of ${o.events.length}`);
    }

    if (o.endCard) {
      const n = Math.round(END_S * fps);
      for (let k = 0; k < n; k++) {
        drawEndCard(ctx, W, H, k / fps);
        await addFrame();
      }
      await silence(n / fps);
    }

    vSource.close();
    aSource?.close();
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => undefined);
    input.dispose();
    throw err;
  }
  input.dispose();
  const buf = (output.target as BufferTarget).buffer!;
  o.onProgress(1, 'Done');
  return {
    blob: new Blob([buf], { type: format.mimeType }),
    ext: format.fileExtension,
    videoCodec: vCodec,
    audioCodec: aCodec,
    duration: frame / fps,
  };
}

// ------------------------------------------------------------------ graphics

const NIGHT = '#0A0D0C';
const FLOOD = '#E9EFEA';
const MIST = '#8A968F';
const BIB = '#C6F432';

function drawCaption(ctx: CanvasRenderingContext2D, W: number, H: number, p: Project, e: MatchEvent, t: number, _title: string) {
  const tag = p.tags.find((x) => x.id === e.tagId);
  const team = p.teams[e.team];
  const u = Math.min(W, H) / 720;
  const k = easeOut(t / 0.35);
  if (k <= 0) return;
  const x = 40 * u;
  // Vertical reels keep the caption above the bottom fifth, where phone apps put their own buttons.
  const bottom = H > W ? H * 0.2 : 56 * u;
  const y = H - bottom - (e.note ? 30 * u : 0);
  const line1 = `${tag?.name ?? ''}`;
  const meta = [team.short, playerLabel(p, e), minuteLabel(e.time, p.periods)].filter(Boolean).join('   ');
  ctx.save();
  ctx.globalAlpha = k;
  ctx.translate((1 - k) * -24 * u, 0);
  ctx.font = `700 ${34 * u}px "Barlow Condensed"`;
  const w1 = ctx.measureText(line1).width;
  ctx.font = `500 ${21 * u}px Barlow`;
  const w2 = ctx.measureText(meta).width;
  const boxW = Math.max(w1 + 30 * u, w2 + 30 * u);
  ctx.fillStyle = 'rgba(10,13,12,0.86)';
  ctx.fillRect(x, y - 36 * u, boxW + 10 * u, 68 * u);
  ctx.fillStyle = team.color;
  ctx.fillRect(x, y - 36 * u, 6 * u, 68 * u);
  ctx.fillStyle = FLOOD;
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${34 * u}px "Barlow Condensed"`;
  ctx.fillText(line1, x + 22 * u, y + 2 * u);
  ctx.font = `500 ${21 * u}px Barlow`;
  ctx.fillStyle = '#C3CCC6';
  ctx.fillText(meta, x + 22 * u, y + 25 * u);
  if (e.note) {
    ctx.font = `500 ${21 * u}px Barlow`;
    const nw = Math.min(W - x * 2, ctx.measureText(e.note).width + 30 * u);
    ctx.fillStyle = BIB;
    ctx.fillRect(x, y + 38 * u, nw + 10 * u, 34 * u);
    ctx.fillStyle = NIGHT;
    ctx.fillText(e.note, x + 16 * u, y + 61 * u, W - x * 2 - 30 * u);
  }
  ctx.restore();
}

function drawTitleCard(ctx: CanvasRenderingContext2D, W: number, H: number, p: Project, o: ReelOptions, t: number) {
  const u = Math.min(W, H) / 720;
  // Square and vertical cards: same layout, nearer the edge and centred top to bottom.
  const narrow = W <= H;
  const dy = (H / u - 720) / 2;
  ctx.fillStyle = NIGHT;
  ctx.fillRect(0, 0, W, H);
  // Faint pitch lines behind the text.
  ctx.save();
  ctx.strokeStyle = 'rgba(233,239,234,0.08)';
  ctx.lineWidth = 3 * u;
  ctx.strokeRect(60 * u, 60 * u, W - 120 * u, H - 120 * u);
  ctx.beginPath();
  ctx.moveTo(W / 2, 60 * u);
  ctx.lineTo(W / 2, H - 60 * u);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 110 * u, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const k = easeOut(t / 0.6);
  const out = t > TITLE_S - 0.35 ? (TITLE_S - t) / 0.35 : 1;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(k, out));
  ctx.translate(0, dy * u);
  const x = (narrow ? 64 : 120) * u;
  ctx.fillStyle = BIB;
  ctx.fillRect(x, 230 * u, 70 * u * k, 6 * u);
  ctx.fillStyle = FLOOD;
  ctx.font = `700 ${74 * u}px "Barlow Condensed"`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(o.title, x, 320 * u, W - 2 * x);
  ctx.font = `600 ${40 * u}px "Barlow Condensed"`;
  const home = p.teams.home;
  const away = p.teams.away;
  ctx.fillStyle = home.color;
  ctx.fillRect(x, 372 * u, 8 * u, 40 * u);
  ctx.fillStyle = FLOOD;
  ctx.fillText(home.name, x + 22 * u, 406 * u);
  const hw = ctx.measureText(home.name).width;
  ctx.fillStyle = MIST;
  ctx.fillText('v', x + 40 * u + hw, 406 * u);
  ctx.fillStyle = away.color;
  ctx.fillRect(x + 78 * u + hw, 372 * u, 8 * u, 40 * u);
  ctx.fillStyle = FLOOD;
  ctx.fillText(away.name, x + 100 * u + hw, 406 * u);
  ctx.font = `500 ${24 * u}px Barlow`;
  ctx.fillStyle = MIST;
  const dateStr = p.date ? new Date(p.date + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  ctx.fillText(`${dateStr}${dateStr ? ', ' : ''}${o.events.length} ${o.events.length === 1 ? 'clip' : 'clips'}`, x, 460 * u);
  ctx.restore();
}

function drawEndCard(ctx: CanvasRenderingContext2D, W: number, H: number, t: number) {
  const u = Math.min(W, H) / 720;
  ctx.fillStyle = NIGHT;
  ctx.fillRect(0, 0, W, H);
  const k = easeOut(t / 0.5);
  ctx.save();
  ctx.globalAlpha = k;
  // The mark: pitch with a play-button centre circle.
  const cx = W / 2;
  const cy = H / 2 - 40 * u;
  const pw = 150 * u;
  const ph = 103 * u;
  ctx.strokeStyle = FLOOD;
  ctx.lineWidth = 6 * u;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.roundRect(cx - pw / 2, cy - ph / 2, pw, ph, 8 * u);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - ph / 2);
  ctx.lineTo(cx, cy - 24 * u);
  ctx.moveTo(cx, cy + 24 * u);
  ctx.lineTo(cx, cy + ph / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 24 * u, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = BIB;
  ctx.beginPath();
  ctx.moveTo(cx - 7 * u, cy - 12 * u);
  ctx.lineTo(cx + 13 * u, cy);
  ctx.lineTo(cx - 7 * u, cy + 12 * u);
  ctx.closePath();
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.fillStyle = FLOOD;
  ctx.font = `600 ${34 * u}px "Barlow Condensed"`;
  ctx.fillText('Made with Regista', cx, cy + 110 * u);
  ctx.font = `500 ${22 * u}px Barlow`;
  ctx.fillStyle = MIST;
  ctx.fillText('Free football video analysis: github.com/BMKoscak/regista', cx, cy + 146 * u);
  ctx.restore();
}

// ------------------------------------------------------------------ AI camera

/**
 * A close look at the picture five times a second inside each clip, turned into a camera path.
 * Falls back to the match scan's path, then to a centred crop, if the detector cannot run.
 */
async function followClips(p: Project, source: Blob | string, o: ReelOptions, aspect: number): Promise<Map<string, CameraTrack | null>> {
  const out = new Map<string, CameraTrack | null>();
  const fallback = (e: MatchEvent) => (p.analysis?.follow ? sliceTrack(p.analysis.follow, e.start, e.end) : null);
  const STEP = 0.2;
  const PAD = 1.5;
  const ranges = o.events.map((e) => {
    const a = Math.max(0, e.start - PAD);
    const n = Math.max(2, Math.ceil((e.end + PAD - a) / STEP));
    return { e, a, n };
  });
  const stamps = ranges.flatMap((r) => Array.from({ length: r.n }, (_, i) => r.a + i * STEP));
  try {
    const { startScan } = await import('../analysis/scan');
    o.onProgress(0, 'Finding the play in each clip');
    const handle = startScan(source, { step: STEP, audio: false, video: true, tier: o.tier, base: o.base, stamps }, (stage, f) =>
      o.onProgress(0.25 * (stage === 'picture' ? f : 0), 'Finding the play in each clip'),
    );
    const onAbort = () => handle.cancel();
    o.signal.addEventListener('abort', onAbort);
    const res = await handle.promise.finally(() => o.signal.removeEventListener('abort', onAbort));
    const v = res.video;
    if (!v) throw new Error('no picture');
    let i0 = 0;
    for (const r of ranges) {
      const i1 = i0 + r.n;
      const cut = v.cut.slice(i0, i1);
      cut[0] = 1; // each clip is its own shot
      const sub = {
        step: STEP,
        t0: r.a,
        grass: v.grass.subarray(i0, i1),
        cut,
        pan: v.pan.subarray(i0, i1),
        count: v.count.subarray(i0, i1),
        bx: v.bx.subarray(i0 * MAX_BLOBS, i1 * MAX_BLOBS),
        by: v.by.subarray(i0 * MAX_BLOBS, i1 * MAX_BLOBS),
        bh: v.bh.subarray(i0 * MAX_BLOBS, i1 * MAX_BLOBS),
        ballX: v.ballX.subarray(i0, i1),
        ballY: v.ballY.subarray(i0, i1),
        top: v.top?.subarray(i0, i1),
      };
      out.set(r.e.id, followTrack(sub, aspect, r.n));
      i0 = i1;
    }
  } catch (err) {
    if ((err as DOMException).name === 'AbortError') throw err;
    for (const r of ranges) out.set(r.e.id, fallback(r.e));
  }
  return out;
}

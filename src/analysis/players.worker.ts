// Finds the players on one frame for the "Show players" overlay, off the main thread.
import { Detector, PERSON } from './detector';
import { analyseFrame, FrameScratch, learnTeams, pitchUnder, shirtColour, teamOf, VH, VW } from './vision';

export type PlayersRequest = { id: number; frame: ImageBitmap; base: string; centers: [number, number, number][] | null };
export type PlayersReply =
  | { id: number; players: { x: number; y: number; h: number; team: number; rgb: [number, number, number] }[]; colors: [number, number, number][] | null }
  | { id: number; error: string };

let det: Promise<Detector> | null = null;
const scratch = new FrameScratch();

self.onmessage = async (e: MessageEvent<PlayersRequest>) => {
  const { id, frame, base, centers } = e.data;
  try {
    det ??= Detector.create(base, 'standard');
    const d = await det;
    const W = Math.min(d.spec.frameWidth, frame.width);
    const H = Math.round((W * frame.height) / frame.width);
    const c = new OffscreenCanvas(W, H);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(frame, 0, 0, W, H);
    frame.close();
    const px = ctx.getImageData(0, 0, W, H).data;
    const sc = new OffscreenCanvas(VW, VH);
    const sctx = sc.getContext('2d', { willReadFrequently: true })!;
    sctx.drawImage(c, 0, 0, VW, VH);
    const fa = analyseFrame(sctx.getImageData(0, 0, VW, VH).data, scratch);
    const found = (await d.detect(px, W, H)).filter((q) => q.cls === PERSON && q.y1 - q.y0 < 0.45 && pitchUnder(scratch.mask, (q.x0 + q.x1) / 2, Math.min(0.995, q.y1)) > 0.55);
    const players = found
      .map((q) => ({ q, rgb: shirtColour(px, W, H, q.x0, q.y0, q.x1, q.y1, fa.grassRGB) }))
      .filter((p): p is { q: (typeof found)[number]; rgb: [number, number, number] } => !!p.rgb)
      .map(({ q, rgb }) => ({ x: (q.x0 + q.x1) / 2, y: q.y1, h: q.y1 - q.y0, team: -1, rgb }));
    // Without a scan, learn the two shirt colours from this frame alone.
    let model = centers ? { centers } : null;
    let colors: [number, number, number][] | null = null;
    if (!model && players.length >= 6) {
      const tm = learnTeams(players.flatMap((p) => Array.from({ length: 6 }, () => p.rgb)));
      if (tm) {
        model = tm;
        colors = tm.colors;
      }
    }
    if (model) for (const p of players) p.team = teamOf(model, ...p.rgb);
    (self as unknown as Worker).postMessage({ id, players, colors } satisfies PlayersReply);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: (err as Error).message } satisfies PlayersReply);
  }
};

// Player markers on the paused frame, and players followed through a clip.
import { tour } from './tour';
import type { TrackMessage, TrackRequest } from '../analysis/track.worker';
import type { PlayersReply, PlayersRequest } from '../analysis/players.worker';
import { commit, exportSource, store, toast } from './store';
import { player } from './player';
import { Project, Side, Tracker, uid } from './types';
import { playerLabel } from './clips';

// ------------------------------------------------------------------ players on the current frame

export interface SeenPlayer {
  x: number;
  y: number;
  h: number;
  side: Side | null;
}

let finder: Worker | null = null;
let ask = 0;
const waiting = new Map<number, (r: PlayersReply) => void>();

/** Find players in the frame the video element is showing, with the trained detector in a worker. */
export async function playersOnFrame(video: HTMLVideoElement, p: Project): Promise<SeenPlayer[] | null> {
  if (!video.videoWidth) return null;
  let frame: ImageBitmap;
  try {
    frame = await createImageBitmap(video);
  } catch {
    return null; // a link without CORS cannot be read
  }
  if (!finder) {
    finder = new Worker(new URL('../analysis/players.worker.ts', import.meta.url), { type: 'module' });
    finder.onmessage = (e: MessageEvent<PlayersReply>) => {
      waiting.get(e.data.id)?.(e.data);
      waiting.delete(e.data.id);
    };
  }
  const id = ++ask;
  const model = p.analysis?.teamModel ?? null;
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  const reply = await new Promise<PlayersReply>((resolve) => {
    waiting.set(id, resolve);
    finder!.postMessage({ id, frame, base, centers: model?.centers ?? null } satisfies PlayersRequest, [frame]);
  });
  // A newer frame was asked for in the meantime.
  if (id !== ask || 'error' in reply) return null;
  const kitSide = (c: [number, number, number]): Side => {
    const dist = (s: Side) => {
      const n = parseInt(p.teams[s].color.slice(1), 16);
      return Math.hypot(((n >> 16) & 255) - c[0], ((n >> 8) & 255) - c[1], (n & 255) - c[2]);
    };
    return dist('home') <= dist('away') ? 'home' : 'away';
  };
  return reply.players.map((q) => {
    let side: Side | null = null;
    if (q.team >= 0) {
      if (model) side = model.sides[q.team];
      else if (reply.colors) {
        const mine = reply.colors[q.team];
        const other = reply.colors[1 - q.team];
        const a = kitSide(mine);
        // Two shirts that both look like one kit: decide by which is closer.
        side = a !== kitSide(other) ? a : q.team === 0 ? 'home' : 'away';
      }
    }
    return { x: q.x, y: q.y, h: q.h, side };
  });
}

export function renderPlayerMarks(ctx: CanvasRenderingContext2D, list: SeenPlayer[], W: number, H: number, p: Project) {
  for (const s of list) {
    const x = s.x * W;
    const y = s.y * H;
    const rx = Math.max(7, s.h * H * 0.35);
    ctx.lineWidth = 2;
    ctx.strokeStyle = s.side ? p.teams[s.side].color : 'rgba(233,239,234,0.7)';
    ctx.setLineDash(s.side ? [] : [3, 3]);
    ctx.beginPath();
    ctx.ellipse(x, y, rx, rx * 0.38, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

// ------------------------------------------------------------------ following a player

export function trackerAt(tr: Tracker, t: number): [number, number] | null {
  const f = (t - tr.start) / tr.step;
  if (f < 0 || f > tr.pts.length - 1) return null;
  const i = Math.floor(f);
  const a = tr.pts[i];
  const b = tr.pts[Math.min(tr.pts.length - 1, i + 1)];
  if (!a && !b) return null;
  if (!a || !b) return a ?? b;
  const k = f - i;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

export const trackerEnd = (tr: Tracker) => tr.start + (tr.pts.length - 1) * tr.step;

/** Ring at the player's feet, a fading trail behind and the label above. */
export function renderTrackers(ctx: CanvasRenderingContext2D, trackers: Tracker[] | undefined, t: number, W: number, H: number) {
  if (!trackers?.length) return;
  for (const tr of trackers) {
    const now = trackerAt(tr, t);
    if (!now) continue;
    const scale = W / 1280;
    // Trail over the last two seconds.
    const steps = Math.round(2 / tr.step);
    const i0 = Math.max(0, Math.floor((t - tr.start) / tr.step) - steps);
    const i1 = Math.floor((t - tr.start) / tr.step);
    ctx.lineCap = 'round';
    for (let i = i0; i < i1; i++) {
      const a = tr.pts[i];
      const b = tr.pts[i + 1];
      if (!a || !b) continue;
      ctx.globalAlpha = 0.15 + 0.6 * ((i - i0) / Math.max(1, i1 - i0));
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = 4 * scale;
      ctx.beginPath();
      ctx.moveTo(a[0] * W, a[1] * H);
      ctx.lineTo(b[0] * W, b[1] * H);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const x = now[0] * W;
    const y = now[1] * H;
    const rx = 22 * scale;
    ctx.lineWidth = 3 * scale;
    ctx.strokeStyle = tr.color;
    ctx.fillStyle = tr.color + '33';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, rx * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (tr.label) {
      ctx.font = `600 ${Math.round(18 * scale)}px "Barlow Condensed", sans-serif`;
      const tw = ctx.measureText(tr.label).width;
      const bx = Math.min(W - tw - 14 * scale, Math.max(4, x - tw / 2 - 7 * scale));
      const by = Math.max(4, y - 90 * scale);
      ctx.fillStyle = 'rgba(10,13,12,0.82)';
      ctx.beginPath();
      ctx.roundRect(bx, by, tw + 14 * scale, 24 * scale, 4 * scale);
      ctx.fill();
      ctx.fillStyle = tr.color;
      ctx.fillRect(bx, by, 3 * scale, 24 * scale);
      ctx.fillStyle = '#E9EFEA';
      ctx.textBaseline = 'middle';
      ctx.fillText(tr.label, bx + 8 * scale, by + 12.5 * scale);
      ctx.textBaseline = 'alphabetic';
    }
  }
}

let cancelFollow: (() => void) | null = null;

/** Follow the player under `at` from the current frame, up to the end of the selected clip or 12 seconds. */
export async function followFrom(at: [number, number], color: string) {
  const s = store.get();
  const source = exportSource(s.media);
  const p = s.project;
  if (!p || !source) return toast('Following a player needs a video file (YouTube and locked links cannot be read).', 'error');
  if (s.following) return;
  const start = player.time;
  const ev = p.events.find((e) => e.id === s.selectedEventId && e.start <= start && e.end > start);
  const end = Math.min(p.video?.duration ?? start + 12, ev ? ev.end : start + 12);
  const step = 1 / 8;
  const label = ev ? (playerLabel(p, ev) ?? '') : '';
  store.set({ following: { fraction: 0 } });
  const worker = new Worker(new URL('../analysis/track.worker.ts', import.meta.url), { type: 'module' });
  try {
    const result = await new Promise<TrackMessage & { type: 'done' }>((resolve, reject) => {
      cancelFollow = () => {
        worker.terminate();
        reject(new DOMException('cancelled', 'AbortError'));
      };
      worker.onmessage = (m: MessageEvent<TrackMessage>) => {
        if (m.data.type === 'progress') store.set({ following: { fraction: m.data.fraction } });
        if (m.data.type === 'done') resolve(m.data);
        if (m.data.type === 'error') reject(new Error(m.data.message));
      };
      worker.onerror = (e) => reject(new Error(e.message || 'Tracking stopped.'));
      const req: TrackRequest = { source, start, end, step, at, base: new URL(import.meta.env.BASE_URL, location.href).href };
      worker.postMessage(req);
    });
    if (!result.found || result.pts.filter(Boolean).length < 6) {
      toast('Could not lock on to a player there. Click right at the feet of a player on a wide shot.', 'error');
      return;
    }
    const tr: Tracker = { id: uid('tr'), label, color, step, start, pts: result.pts };
    commit((q) => ({ ...q, trackers: [...(q.trackers ?? []), tr] }));
    tour.mark('follow');
    const secs = (result.pts.length - 1) * step;
    toast(`Followed for ${secs.toFixed(1)} s. It shows when you play this moment and in exported reels.`);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') toast(`Tracking stopped: ${(e as Error).message}`, 'error');
  } finally {
    worker.terminate();
    cancelFollow = null;
    store.set({ following: null });
  }
}

export function stopFollow() {
  cancelFollow?.();
}

export function trackersAt(p: Project, t: number) {
  return (p.trackers ?? []).filter((tr) => t >= tr.start - 0.01 && t <= trackerEnd(tr) + 0.01);
}

export function updateTracker(id: string, patch: Partial<Tracker>) {
  commit((p) => ({ ...p, trackers: (p.trackers ?? []).map((t) => (t.id === id ? { ...t, ...patch } : t)) }), 'tracker' + id);
}

export function deleteTracker(id: string) {
  commit((p) => ({ ...p, trackers: (p.trackers ?? []).filter((t) => t.id !== id) }));
}

// Renders telestrator drawings. Shared by the editor overlay and the reel exporter so both look the same.
import { Drawing } from './types';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type P = { x: number; y: number };

export const DRAW_COLORS = ['#FF5C26', '#C6F432', '#E9EFEA', '#4DA8FF', '#FFD23F', '#FF4D6A'];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);

/** Quadratic control point so the curve passes through `mid`. */
function control(a: P, mid: P, b: P): P {
  return { x: 2 * mid.x - (a.x + b.x) / 2, y: 2 * mid.y - (a.y + b.y) / 2 };
}

function pathPoints(d: Drawing, w: number, h: number): P[] {
  const pts = d.pts.map(([x, y]) => ({ x: x * w, y: y * h }));
  if ((d.kind === 'pass' || d.kind === 'run') && pts.length === 3) {
    const c = control(pts[0], pts[1], pts[2]);
    const out: P[] = [];
    for (let i = 0; i <= 32; i++) {
      const t = i / 32;
      const u = 1 - t;
      out.push({ x: u * u * pts[0].x + 2 * u * t * c.x + t * t * pts[2].x, y: u * u * pts[0].y + 2 * u * t * c.y + t * t * pts[2].y });
    }
    return out;
  }
  return pts;
}

/** Cut a polyline to a fraction of its length. */
function partial(pts: P[], k: number): P[] {
  if (k >= 1 || pts.length < 2) return pts;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  let left = total * k;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (seg >= left) {
      const r = seg ? left / seg : 0;
      out.push({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * r, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * r });
      return out;
    }
    left -= seg;
    out.push(pts[i]);
  }
  return out;
}

function stroke(ctx: Ctx, pts: P[], color: string, width: number, dash: number[] = []) {
  if (pts.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash);
  // Dark underlay keeps lines readable on bright grass.
  ctx.strokeStyle = 'rgba(0,0,0,0.42)';
  ctx.lineWidth = width + Math.max(2, width * 0.7);
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
}

function arrowHead(ctx: Ctx, pts: P[], color: string, size: number) {
  if (pts.length < 2) return;
  const a = pts[pts.length - 1];
  let b = pts[pts.length - 2];
  for (let i = pts.length - 2; i >= 0; i--) {
    b = pts[i];
    if (Math.hypot(a.x - b.x, a.y - b.y) > size * 0.6) break;
  }
  const ang = Math.atan2(a.y - b.y, a.x - b.x);
  ctx.save();
  ctx.translate(a.x, a.y);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(size * 0.35, 0);
  ctx.lineTo(-size, size * 0.62);
  ctx.lineTo(-size * 0.7, 0);
  ctx.lineTo(-size, -size * 0.62);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0,0,0,0.42)';
  ctx.lineWidth = Math.max(2, size * 0.25);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export interface DrawOpts {
  /** 0..1 animate-in progress. 1 draws everything. */
  progress?: number;
  selectedId?: string | null;
  /** Font family available on the page. */
  font?: string;
}

export function renderDrawings(ctx: Ctx, drawings: Drawing[], w: number, h: number, o: DrawOpts = {}) {
  const prog = o.progress ?? 1;
  const n = drawings.length;
  const lw = Math.max(2.5, w * 0.0034);
  drawings.forEach((d, i) => {
    // Stagger: each drawing animates in its own slice of the progress.
    const k = n > 1 ? ease((prog - (i / n) * 0.55) / 0.45) : ease(prog);
    if (k <= 0) return;
    const sel = o.selectedId === d.id;
    const pts = pathPoints(d, w, h);
    ctx.save();
    switch (d.kind) {
      case 'pass':
      case 'run': {
        const part = partial(pts, k);
        const dash = d.kind === 'run' ? [lw * 2.6, lw * 1.8] : [];
        stroke(ctx, part, d.color, lw, dash);
        if (k > 0.9) arrowHead(ctx, pts, d.color, lw * 4.2);
        break;
      }
      case 'line': {
        stroke(ctx, partial(pts, k), d.color, lw * 0.9);
        for (const p of pts) {
          ctx.fillStyle = d.color;
          ctx.globalAlpha = k;
          ctx.beginPath();
          ctx.arc(p.x, p.y, lw * 1.3, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'pen': {
        stroke(ctx, partial(pts, k), d.color, lw * 0.9);
        break;
      }
      case 'zone': {
        if (pts.length < 3) {
          stroke(ctx, pts, d.color, lw * 0.7);
          break;
        }
        ctx.globalAlpha = k;
        ctx.beginPath();
        pts.forEach((p, j) => (j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.closePath();
        ctx.fillStyle = hexA(d.color, 0.24);
        ctx.fill();
        ctx.setLineDash([lw * 2, lw * 1.4]);
        ctx.strokeStyle = hexA(d.color, 0.95);
        ctx.lineWidth = lw * 0.7;
        ctx.stroke();
        break;
      }
      case 'spotlight': {
        const c = pts[0];
        const rx = (d.size ?? 0.02) * w * (0.6 + 0.4 * k);
        const ry = rx * 0.4;
        // Light cone rising from the ring.
        const g = ctx.createLinearGradient(0, c.y - rx * 3.6, 0, c.y);
        g.addColorStop(0, hexA(d.color, 0));
        g.addColorStop(1, hexA(d.color, 0.28 * k));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(c.x - rx, c.y);
        ctx.lineTo(c.x - rx * 0.55, c.y - rx * 3.6);
        ctx.lineTo(c.x + rx * 0.55, c.y - rx * 3.6);
        ctx.lineTo(c.x + rx, c.y);
        ctx.closePath();
        ctx.fill();
        const rg = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, rx);
        rg.addColorStop(0, hexA(d.color, 0.05));
        rg.addColorStop(1, hexA(d.color, 0.38 * k));
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.scale(1, ry / rx);
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.lineWidth = lw * 0.9;
        ctx.strokeStyle = 'rgba(0,0,0,0.4)';
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, rx + lw * 0.4, ry + lw * 0.4, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = d.color;
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'text': {
        const c = pts[0];
        const fs = Math.max(13, w * 0.021);
        ctx.globalAlpha = k;
        ctx.font = `600 ${fs}px ${o.font ?? '"Barlow Condensed", sans-serif'}`;
        const text = d.text || 'Label';
        const tw = ctx.measureText(text).width;
        const padX = fs * 0.55;
        const bh = fs * 1.6;
        const bw = tw + padX * 2 + fs * 0.25;
        // Keep the whole label inside the frame.
        const x = Math.max(4, Math.min(c.x, w - bw - 4));
        const y = Math.max(bh / 2 + 4, Math.min(c.y, h - bh / 2 - 4));
        ctx.fillStyle = 'rgba(10,13,12,0.82)';
        ctx.beginPath();
        ctx.roundRect(x, y - bh / 2, bw, bh, fs * 0.2);
        ctx.fill();
        ctx.fillStyle = d.color === '#E9EFEA' ? '#C6F432' : d.color;
        ctx.fillRect(x, y - bh / 2, fs * 0.25, bh);
        ctx.fillStyle = '#E9EFEA';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + padX + fs * 0.25, y + fs * 0.06);
        break;
      }
    }
    ctx.restore();
    if (sel) drawHandles(ctx, d, w, h);
  });
}

function drawHandles(ctx: Ctx, d: Drawing, w: number, h: number) {
  ctx.save();
  for (const [x, y] of d.pts) {
    ctx.fillStyle = '#0A0D0C';
    ctx.strokeStyle = '#C6F432';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x * w, y * h, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/** Hit-test a drawing in pixel space. Returns the handle index when a handle is hit, -1 for the body. */
export function hitDrawing(d: Drawing, px: number, py: number, w: number, h: number): number | null {
  for (let i = 0; i < d.pts.length; i++) {
    if (Math.hypot(d.pts[i][0] * w - px, d.pts[i][1] * h - py) < 10) return i;
  }
  const pts = pathPoints(d, w, h);
  if (d.kind === 'spotlight') {
    const rx = (d.size ?? 0.02) * w;
    const c = pts[0];
    return ((px - c.x) / rx) ** 2 + ((py - c.y) / (rx * 0.4)) ** 2 < 1.6 ? -1 : null;
  }
  if (d.kind === 'text') {
    const c = pts[0];
    return px >= c.x - 6 && px <= c.x + 260 && Math.abs(py - c.y) < 18 ? -1 : null;
  }
  if (d.kind === 'zone' && pts.length > 2) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      if (pts[i].y > py !== pts[j].y > py && px < ((pts[j].x - pts[i].x) * (py - pts[i].y)) / (pts[j].y - pts[i].y) + pts[i].x) inside = !inside;
    }
    if (inside) return -1;
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((px - a.x) * (b.x - a.x) + (py - a.y) * (b.y - a.y)) / l2)) : 0;
    if (Math.hypot(px - (a.x + t * (b.x - a.x)), py - (a.y + t * (b.y - a.y))) < 9) return -1;
  }
  return null;
}

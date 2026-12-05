// Broadcast-style 2.5D renderer for the demo match. Plain canvas 2D, one main-stand camera.
// The wide option instead films from one fixed tripod on the stand, the way most clubs record.
import { PITCH, Player, Sim, Vec } from './sim';
import { TEAMS } from './script';

type V3 = { x: number; y: number; z: number };
const v3 = (x: number, y: number, z: number): V3 => ({ x, y, z });
const sub3 = (a: V3, b: V3) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V3, b: V3) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const norm = (a: V3) => {
  const l = Math.hypot(a.x, a.y, a.z);
  return v3(a.x / l, a.y / l, a.z / l);
};

export interface Projected {
  x: number;
  y: number;
  s: number; // pixels per metre at this depth
  d: number; // depth
}

/** A fixed tripod high on the main stand at the halfway line, showing nearly the whole pitch. */
export const WIDE = { on: false, pos: { x: 0, y: -66, z: 19 }, target: { x: 0, y: 4, z: 0 }, halfWidthM: 62 };

export class Camera {
  pos: V3;
  f: number;
  r: V3;
  u: V3;
  fw: V3;
  constructor(public W: number, public H: number, sim: Sim) {
    this.pos = WIDE.on ? v3(WIDE.pos.x, WIDE.pos.y, WIDE.pos.z) : v3(sim.cam.x * 0.42, -80, 27);
    const tgt = WIDE.on ? v3(WIDE.target.x, WIDE.target.y, WIDE.target.z) : v3(sim.cam.x, sim.cam.y, 0);
    this.fw = norm(sub3(tgt, this.pos));
    this.r = norm(cross(this.fw, v3(0, 0, 1)));
    this.u = cross(this.r, this.fw);
    const dist = Math.hypot(tgt.x - this.pos.x, tgt.y - this.pos.y, tgt.z - this.pos.z);
    const halfWidthM = WIDE.on ? WIDE.halfWidthM : 25 / sim.cam.zoom;
    this.f = ((W / 2) * dist) / halfWidthM;
  }
  p(x: number, y: number, z = 0): Projected {
    const d = sub3(v3(x, y, z), this.pos);
    const zc = Math.max(0.5, dot(d, this.fw));
    return { x: this.W / 2 + (this.f * dot(d, this.r)) / zc, y: this.H / 2 - (this.f * dot(d, this.u)) / zc, s: this.f / zc, d: zc };
  }
}

// Deterministic PRNG for crowd and grain.
function mulberry(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface CrowdDot { x: number; y: number; z: number; c: string; ph: number; w: number }
const crowd: CrowdDot[] = [];
{
  const rnd = mulberry(7);
  const palette = ['#1c222b', '#262c36', '#323843', '#3d434d', '#4a505a', '#5d636c', '#80858c', '#a9adb2', '#6b2a33', '#2c3a52'];
  const pick = () => palette[Math.floor(rnd() * palette.length)];
  // Far stand: rows rising from y=41 to y=72 (z=1 to 26). Each end of the stand leans to one team.
  for (let row = 0; row < 38; row++) {
    const k = row / 37;
    const y = 41.5 + k * 30;
    const z = 1.2 + k * 24.5;
    for (let x = -74; x < 74; x += 0.55 + rnd() * 0.35) {
      if (rnd() < 0.08) continue;
      let c = pick();
      if (x < -34 && rnd() < 0.42) c = rnd() < 0.85 ? TEAMS.home.shirt : '#dfe6ee';
      if (x > 34 && rnd() < 0.42) c = rnd() < 0.85 ? TEAMS.away.shirt : '#1B2440';
      crowd.push({ x: x + rnd() * 0.2, y, z: z + rnd() * 0.15, c, ph: rnd() * 6.28, w: 0.34 + rnd() * 0.12 });
    }
  }
  // End stands behind each goal.
  for (const side of [-1, 1]) {
    for (let row = 0; row < 24; row++) {
      const k = row / 23;
      const x = side * (59 + k * 26);
      const z = 1 + k * 20;
      for (let y = -44; y < 44; y += 0.7 + rnd() * 0.4) {
        if (rnd() < 0.15) continue;
        let c = pick();
        if (rnd() < 0.35) c = side < 0 ? TEAMS.home.shirt : TEAMS.away.shirt;
        crowd.push({ x, y: y * (1 + k * 0.12), z, c, ph: rnd() * 6.28, w: 0.4 });
      }
    }
  }
}

function poly(ctx: CanvasRenderingContext2D, cam: Camera, pts: [number, number, number?][]) {
  ctx.beginPath();
  pts.forEach(([x, y, z], i) => {
    const q = cam.p(x, y, z ?? 0);
    if (i === 0) ctx.moveTo(q.x, q.y);
    else ctx.lineTo(q.x, q.y);
  });
  ctx.closePath();
}

function line(ctx: CanvasRenderingContext2D, cam: Camera, pts: [number, number][], z = 0) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = cam.p(pts[i][0], pts[i][1], z);
    const b = cam.p(pts[i + 1][0], pts[i + 1][1], z);
    ctx.lineWidth = Math.max(0.8, 0.12 * (a.s + b.s) * 0.5);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number, n = 40): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}

function drawBackdrop(ctx: CanvasRenderingContext2D, cam: Camera, t: number, jump: number) {
  const { W, H } = cam;
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.5);
  sky.addColorStop(0, '#030506');
  sky.addColorStop(1, '#0b1210');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Far stand body.
  ctx.fillStyle = '#10161a';
  poly(ctx, cam, [[-80, 40, 0], [80, 40, 0], [80, 74, 27], [-80, 74, 27]]);
  ctx.fill();
  // Ends.
  ctx.fillStyle = '#0d1316';
  poly(ctx, cam, [[-58, -45, 0], [-58, 45, 0], [-86, 50, 22], [-86, -50, 22]]);
  ctx.fill();
  poly(ctx, cam, [[58, -45, 0], [58, 45, 0], [86, 50, 22], [86, -50, 22]]);
  ctx.fill();

  // Crowd: one small block per fan, with a slight bob.
  for (const c of crowd) {
    const q = cam.p(c.x, c.y, c.z + (jump > 0 ? Math.max(0, Math.sin(t * 9 + c.ph)) * 0.35 * jump : 0));
    if (q.x < -4 || q.x > W + 4 || q.y < -4 || q.y > H) continue;
    const s = Math.max(0.8, q.s * c.w);
    ctx.fillStyle = c.c;
    ctx.fillRect(q.x - s / 2, q.y - s * 1.3, s, s * 1.3);
  }
  // Haze over the stands keeps the pitch the brightest thing on screen.
  const hz = cam.p(0, 40, 0);
  ctx.fillStyle = 'rgba(6,9,10,0.38)';
  ctx.fillRect(0, 0, W, Math.max(0, hz.y));
  // Roof edge and floodlight row.
  const r0 = cam.p(-80, 74, 27);
  const r1 = cam.p(80, 74, 27);
  ctx.strokeStyle = '#1d2629';
  ctx.lineWidth = Math.max(2, r0.s * 1.4);
  ctx.beginPath();
  ctx.moveTo(r0.x, r0.y);
  ctx.lineTo(r1.x, r1.y);
  ctx.stroke();
  for (let x = -70; x <= 70; x += 14) {
    const q = cam.p(x, 75, 28.5);
    if (q.x < -80 || q.x > W + 80) continue;
    const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, q.s * 9);
    g.addColorStop(0, 'rgba(255,255,240,0.95)');
    g.addColorStop(0.15, 'rgba(240,248,255,0.35)');
    g.addColorStop(1, 'rgba(240,248,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(q.x - q.s * 9, q.y - q.s * 9, q.s * 18, q.s * 18);
  }
}

function drawPitch(ctx: CanvasRenderingContext2D, cam: Camera) {
  // Surround.
  ctx.fillStyle = '#1c4a28';
  poly(ctx, cam, [[-60, -46], [60, -46], [60, 40], [-60, 40]]);
  ctx.fill();
  // Mowing stripes.
  const n = 18;
  const w = (PITCH.halfL * 2) / n;
  for (let i = 0; i < n; i++) {
    const x0 = -PITCH.halfL + i * w;
    ctx.fillStyle = i % 2 ? '#2d7139' : '#286533';
    poly(ctx, cam, [[x0, -PITCH.halfW - 3], [x0 + w, -PITCH.halfW - 3], [x0 + w, PITCH.halfW + 3], [x0, PITCH.halfW + 3]]);
    ctx.fill();
  }
  // Floodlit hotspot.
  const c = cam.p(cam.pos.x * 0.6, 4);
  const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, cam.W * 0.75);
  g.addColorStop(0, 'rgba(210,255,200,0.10)');
  g.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = g;
  poly(ctx, cam, [[-60, -46], [60, -46], [60, 40], [-60, 40]]);
  ctx.fill();

  // Advertising boards along the far touchline.
  const boards = ['regista', 'Riverside', 'regista', 'Northgate', 'regista', 'Matchday'];
  for (let i = 0; i < 20; i++) {
    const x0 = -60 + i * 6;
    const a = cam.p(x0, 37, 0);
    const b = cam.p(x0 + 6, 37, 0);
    const c2 = cam.p(x0, 37, 0.95);
    if (b.x < 0 || a.x > cam.W) continue;
    const label = boards[i % boards.length];
    const lime = label === 'regista';
    ctx.save();
    ctx.setTransform((b.x - a.x) / 6, (b.y - a.y) / 6, (c2.x - a.x) / 0.95, (c2.y - a.y) / 0.95, a.x, a.y);
    ctx.fillStyle = lime ? '#0A0D0C' : '#14202b';
    ctx.fillRect(0, 0, 6, 0.95);
    ctx.fillStyle = lime ? '#C6F432' : '#E9EFEA';
    ctx.scale(1, -1);
    ctx.font = '600 0.62px "Barlow Condensed"';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 3, -0.47);
    ctx.restore();
  }

  // Lines.
  const L = PITCH.halfL;
  const Wd = PITCH.halfW;
  ctx.strokeStyle = 'rgba(244,248,240,0.86)';
  ctx.lineCap = 'round';
  line(ctx, cam, [[-L, -Wd], [L, -Wd], [L, Wd], [-L, Wd], [-L, -Wd]]);
  line(ctx, cam, [[0, -Wd], [0, Wd]]);
  line(ctx, cam, arc(0, 0, 9.15, 0, Math.PI * 2, 64));
  for (const s of [-1, 1]) {
    const gx = s * L;
    line(ctx, cam, [[gx, -20.16], [gx - s * 16.5, -20.16], [gx - s * 16.5, 20.16], [gx, 20.16]]);
    line(ctx, cam, [[gx, -9.16], [gx - s * 5.5, -9.16], [gx - s * 5.5, 9.16], [gx, 9.16]]);
    const spot = gx - s * 11;
    const a = Math.acos(5.5 / 9.15);
    line(ctx, cam, s > 0 ? arc(spot, 0, 9.15, Math.PI - a, Math.PI + a, 20) : arc(spot, 0, 9.15, -a, a, 20));
    for (const cy of [-Wd, Wd]) {
      const a0 = s > 0 ? (cy < 0 ? Math.PI / 2 : Math.PI) : cy < 0 ? 0 : -Math.PI / 2;
      line(ctx, cam, arc(gx, cy, 1, a0, a0 + Math.PI / 2, 8));
    }
    const ps = cam.p(spot, 0);
    ctx.fillStyle = 'rgba(244,248,240,0.86)';
    ctx.beginPath();
    ctx.ellipse(ps.x, ps.y, ps.s * 0.2, ps.s * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const cs = cam.p(0, 0);
  ctx.beginPath();
  ctx.ellipse(cs.x, cs.y, cs.s * 0.2, cs.s * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawGoal(ctx: CanvasRenderingContext2D, cam: Camera, side: number, sim: Sim) {
  const gx = side * PITCH.halfL;
  const depth = 2.2;
  const hw = PITCH.goalHalfW;
  const h = PITCH.goalH;
  const bulge = sim.netBulge && sim.netBulge.side === side ? sim.netBulge : null;
  const bAmt = (y: number, z: number) => {
    if (!bulge) return 0;
    const age = sim.t - bulge.t;
    if (age < 0) return 0;
    const fall = Math.exp(-age * 2.2) * Math.cos(age * 9);
    const dd = (y - bulge.y) ** 2 + ((z - bulge.z) * 1.5) ** 2;
    return Math.exp(-dd / 3) * 0.9 * fall;
  };
  const back = (y: number, z: number): [number, number, number] => [gx + side * (depth - (h - z) * 0.25 + bAmt(y, z)), y, z];
  ctx.strokeStyle = 'rgba(235,240,235,0.32)';
  ctx.lineWidth = 1;
  // Back net grid.
  for (let y = -hw; y <= hw + 0.01; y += 0.45) {
    ctx.beginPath();
    for (let z = 0; z <= h + 0.01; z += 0.3) {
      const [x, yy, zz] = back(y, z);
      const q = cam.p(x, yy, zz);
      if (z === 0) ctx.moveTo(q.x, q.y);
      else ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
  }
  for (let z = 0; z <= h + 0.01; z += 0.4) {
    ctx.beginPath();
    for (let y = -hw; y <= hw + 0.01; y += 0.3) {
      const [x, yy, zz] = back(y, z);
      const q = cam.p(x, yy, zz);
      if (y === -hw) ctx.moveTo(q.x, q.y);
      else ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
  }
  // Side nets and roof.
  for (const yy of [-hw, hw]) {
    for (let k = 0; k <= 1.001; k += 0.2) {
      const a = cam.p(gx, yy, h * k);
      const [bx, by, bz] = back(yy, h * k);
      const b = cam.p(bx, by, bz);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
  for (let y = -hw; y <= hw + 0.01; y += 0.6) {
    const a = cam.p(gx, y, h);
    const [bx, by, bz] = back(y, h);
    const b = cam.p(bx, by, bz);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  // Posts and crossbar.
  const p0 = cam.p(gx, -hw, 0);
  const p1 = cam.p(gx, -hw, h);
  const p2 = cam.p(gx, hw, h);
  const p3 = cam.p(gx, hw, 0);
  ctx.strokeStyle = '#f7faf6';
  ctx.lineWidth = Math.max(2, p1.s * 0.13);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.stroke();
}

function shadow(ctx: CanvasRenderingContext2D, cam: Camera, x: number, y: number, r: number, alpha: number) {
  // Four faint floodlight shadows, like a real night match.
  for (const [dx, dy] of [[0.55, 0.5], [-0.55, 0.5], [0.5, -0.45], [-0.5, -0.45]]) {
    const q = cam.p(x + dx * 0.9, y + dy * 0.9);
    ctx.fillStyle = `rgba(0,0,0,${alpha * 0.45})`;
    ctx.beginPath();
    ctx.ellipse(q.x, q.y, q.s * r * 1.25, q.s * r * 0.42, Math.atan2(dy, dx) * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
  const q = cam.p(x, y);
  ctx.fillStyle = `rgba(0,0,0,${alpha})`;
  ctx.beginPath();
  ctx.ellipse(q.x, q.y, q.s * r, q.s * r * 0.38, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawPlayer(ctx: CanvasRenderingContext2D, cam: Camera, p: Player) {
  const kit = TEAMS[p.team];
  const f = cam.p(p.pos.x, p.pos.y);
  const top = cam.p(p.pos.x, p.pos.y, 1.82);
  const Hh = f.y - top.y;
  const sp = Math.hypot(p.vel.x, p.vel.y);
  const facing = Math.abs(p.vel.x) > 0.3 ? Math.sign(p.vel.x) : p.team === 'home' ? 1 : -1;
  const swing = Math.sin(p.phase) * Math.min(1, sp / 3);
  const shirt = p.gk ? kit.gk : kit.shirt;
  const shorts = p.gk ? '#141a1e' : kit.shorts;
  const socks = p.gk ? kit.gk : kit.socks;

  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(p.lean);
  const w = Hh * 0.3;
  // Legs.
  ctx.lineCap = 'round';
  ctx.lineWidth = Hh * 0.085;
  for (const k of [1, -1]) {
    const fx = swing * k * Hh * 0.2;
    const lift = Math.max(0, swing * k) * Hh * 0.06;
    ctx.strokeStyle = socks;
    ctx.beginPath();
    ctx.moveTo(k * w * 0.18, -Hh * 0.46);
    ctx.lineTo(fx, -lift - Hh * 0.03);
    ctx.stroke();
    ctx.fillStyle = '#0d0f10';
    ctx.beginPath();
    ctx.ellipse(fx + facing * Hh * 0.025, -lift - Hh * 0.02, Hh * 0.055, Hh * 0.03, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Shorts.
  ctx.fillStyle = shorts;
  ctx.fillRect(-w * 0.45, -Hh * 0.6, w * 0.9, Hh * 0.17);
  // Arms.
  ctx.lineWidth = Hh * 0.065;
  ctx.strokeStyle = shirt;
  for (const k of [1, -1]) {
    ctx.beginPath();
    ctx.moveTo(k * w * 0.42, -Hh * 0.8);
    if (p.arms > 0) ctx.lineTo(k * w * 0.9, -Hh * (0.8 + 0.28 * p.arms));
    else ctx.lineTo(k * w * 0.52 - swing * k * Hh * 0.12, -Hh * 0.55);
    ctx.stroke();
  }
  // Torso with a shaded side.
  ctx.fillStyle = shirt;
  ctx.beginPath();
  ctx.roundRect(-w * 0.5 + facing * Hh * 0.015, -Hh * 0.86, w, Hh * 0.3, Hh * 0.05);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(facing > 0 ? -w * 0.5 : w * 0.18, -Hh * 0.84, w * 0.32, Hh * 0.27);
  // Number.
  if (Hh > 24) {
    ctx.fillStyle = p.team === 'away' && !p.gk ? '#1B2440' : '#ffffff';
    ctx.font = `700 ${Math.round(Hh * 0.17)}px "Barlow Condensed"`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(p.num), facing * Hh * 0.015, -Hh * 0.71);
  }
  // Head.
  ctx.fillStyle = p.skin;
  ctx.beginPath();
  ctx.arc(facing * Hh * 0.02, -Hh * 0.93, Hh * 0.068, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = p.hair;
  ctx.beginPath();
  ctx.arc(facing * Hh * 0.012, -Hh * 0.945, Hh * 0.066, Math.PI * 1.05, Math.PI * 1.95);
  ctx.fill();
  ctx.restore();
}

function drawBall(ctx: CanvasRenderingContext2D, cam: Camera, sim: Sim) {
  const b = sim.ball;
  const q = cam.p(b.pos.x, b.pos.y, b.z + 0.11);
  const r = Math.max(2.2, q.s * 0.15);
  ctx.fillStyle = '#fbfbf7';
  ctx.beginPath();
  ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(20,20,20,0.55)';
  ctx.beginPath();
  ctx.arc(q.x + Math.cos(b.spin) * r * 0.35, q.y + Math.sin(b.spin) * r * 0.35, r * 0.32, 0, Math.PI * 2);
  ctx.fill();
}

function fmtClock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function drawScoreBug(ctx: CanvasRenderingContext2D, sim: Sim) {
  const x = 40;
  const y = 34;
  const h = 34;
  ctx.save();
  ctx.font = '600 22px "Barlow Condensed"';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(10,13,12,0.92)';
  ctx.beginPath();
  ctx.roundRect(x, y, 268, h, 4);
  ctx.fill();
  ctx.fillStyle = TEAMS.home.shirt;
  ctx.fillRect(x, y, 5, h);
  ctx.fillStyle = TEAMS.away.shirt;
  ctx.fillRect(x + 175, y, 5, h);
  ctx.fillStyle = '#E9EFEA';
  ctx.textAlign = 'left';
  ctx.fillText(TEAMS.home.short, x + 16, y + h / 2 + 1);
  ctx.textAlign = 'right';
  ctx.fillText(TEAMS.away.short, x + 166, y + h / 2 + 1);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#C6F432';
  ctx.fillRect(x + 64, y + 5, 54, h - 10);
  ctx.fillStyle = '#0A0D0C';
  ctx.font = '700 22px "Barlow Condensed"';
  ctx.fillText(`${sim.score.home}–${sim.score.away}`, x + 91, y + h / 2 + 1);
  ctx.fillStyle = '#E9EFEA';
  ctx.font = '500 21px "Barlow Condensed"';
  ctx.fillText(fmtClock(sim.clockAt(sim.t)), x + 226, y + h / 2 + 1);
  ctx.restore();
}

function drawTransition(ctx: CanvasRenderingContext2D, sim: Sim, W: number, H: number) {
  const tr = sim.transition;
  if (!tr) return;
  const k = (sim.t - tr.start) / 1.4;
  if (k < 0 || k > 1) return;
  // Band sweeps in, holds, sweeps out.
  const inK = Math.min(1, k / 0.38);
  const outK = Math.max(0, (k - 0.62) / 0.38);
  const ease = (x: number) => 1 - Math.pow(1 - x, 3);
  const x0 = -W * 0.4 + (W * 1.8) * ease(outK);
  const x1 = -W * 0.4 + (W * 1.8) * ease(inK);
  ctx.save();
  ctx.fillStyle = '#C6F432';
  ctx.beginPath();
  ctx.moveTo(x0, 0);
  ctx.lineTo(x1, 0);
  ctx.lineTo(x1 - W * 0.4, H);
  ctx.lineTo(x0 - W * 0.4, H);
  ctx.closePath();
  ctx.fill();
  if (k > 0.25 && k < 0.75) {
    ctx.fillStyle = '#0A0D0C';
    ctx.font = '700 120px "Barlow Condensed"';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tr.label, W / 2, H / 2);
  }
  ctx.restore();
}

export function renderFrame(ctx: CanvasRenderingContext2D, sim: Sim, W: number, H: number): Camera {
  const cam = new Camera(W, H, sim);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Fans only jump after a goal; a still crowd also keeps the video small.
  const since = sim.netBulge ? sim.t - sim.netBulge.t : 99;
  const jump = since >= 0 && since < 6 ? Math.min(1, since * 3) * Math.max(0, 1 - since / 6) : 0;
  drawBackdrop(ctx, cam, sim.t, jump);
  drawPitch(ctx, cam);

  for (const p of sim.players) shadow(ctx, cam, p.pos.x, p.pos.y, 0.42, 0.33);
  if (!sim.ball.inNet || true) shadow(ctx, cam, sim.ball.pos.x, sim.ball.pos.y, 0.13 + sim.ball.z * 0.02, 0.3 / (1 + sim.ball.z * 0.4));

  // Depth-sorted draw list: goals, players, ball.
  type Item = { d: number; draw: () => void };
  const items: Item[] = [];
  for (const side of [-1, 1]) items.push({ d: cam.p(side * (PITCH.halfL + 1), 0).d, draw: () => drawGoal(ctx, cam, side, sim) });
  for (const p of sim.players) items.push({ d: cam.p(p.pos.x, p.pos.y).d, draw: () => drawPlayer(ctx, cam, p) });
  items.push({ d: cam.p(sim.ball.pos.x, sim.ball.pos.y).d - 0.3, draw: () => drawBall(ctx, cam, sim) });
  items.sort((a, b) => b.d - a.d);
  for (const it of items) it.draw();

  // Light grade and vignette for a broadcast look.
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);

  if (!WIDE.on) drawScoreBug(ctx, sim);
  ctx.save();
  ctx.font = '500 15px Barlow';
  ctx.fillStyle = 'rgba(233,239,234,0.55)';
  ctx.textAlign = 'right';
  ctx.fillText('Generated demo footage', W - 28, H - 24);
  ctx.restore();
  drawTransition(ctx, sim, W, H);
  return cam;
}

export function project(cam: Camera, p: Vec, z = 0) {
  const q = cam.p(p.x, p.y, z);
  return { x: q.x / cam.W, y: q.y / cam.H };
}

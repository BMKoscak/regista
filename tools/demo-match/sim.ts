// Deterministic, scripted football simulation used to render Regista's demo match.
// World units are metres. Pitch: x in [-52.5, 52.5] (length), y in [-34, 34] (width), z up.
// The broadcast camera sits on the y < 0 side.

export type Vec = { x: number; y: number };
export type TeamId = 'home' | 'away';

export interface Player {
  id: string;
  team: TeamId;
  num: number;
  name: string;
  gk: boolean;
  base: Vec; // formation slot in an "attacking +x" frame, roughly -1..1
  pos: Vec;
  vel: Vec;
  phase: number; // run cycle
  target: Vec | null; // scripted run target
  runSpeed: number;
  lean: number; // radians, used for dives and falls
  arms: number; // 0 = running, 1 = celebrating
  skin: string;
  hair: string;
  seed: number;
}

export interface Flight {
  from: Vec;
  to: Vec;
  z0: number;
  z1: number;
  apex: number;
  t0: number;
  dur: number;
  kind: 'ground' | 'air' | 'shot';
  onArrive: () => void;
}

export interface DemoEvent {
  t: number;
  tag: string;
  team: TeamId;
  player: string;
}

export interface AudioCue {
  t: number;
  type: 'kick' | 'whistle' | 'longWhistle' | 'swell' | 'roar' | 'ooh' | 'net';
  amount: number;
}

export interface Transition {
  start: number;
  label: string;
}

export interface Period {
  label: string;
  videoTime: number;
  matchClock: number; // seconds on the match clock at videoTime
}

export const PITCH = { halfL: 52.5, halfW: 34, goalHalfW: 3.66, goalH: 2.44 };

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const len = (v: Vec) => Math.hypot(v.x, v.y);
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const v = (x: number, y: number): Vec => ({ x, y });

// Formation slots, attacking +x. y < 0 is the right-hand side when facing +x.
const HOME_433: Array<[number, string, boolean, number, number]> = [
  [1, 'Novak', true, -0.95, 0],
  [2, 'Kranjc', false, -0.55, -0.74],
  [4, 'Horvat', false, -0.62, -0.26],
  [5, 'Zupan', false, -0.62, 0.26],
  [3, 'Kos', false, -0.55, 0.74],
  [6, 'Vidmar', false, -0.34, 0],
  [8, 'Golob', false, -0.08, -0.36],
  [10, 'Mlakar', false, -0.08, 0.36],
  [7, 'Turk', false, 0.32, -0.7],
  [9, 'Petek', false, 0.42, 0],
  [11, 'Bizjak', false, 0.32, 0.7],
];

const AWAY_442: Array<[number, string, boolean, number, number]> = [
  [1, 'Hale', true, -0.95, 0],
  [2, 'Okafor', false, -0.56, -0.72],
  [5, 'Brennan', false, -0.62, -0.24],
  [4, 'Lindqvist', false, -0.62, 0.24],
  [3, 'Moreau', false, -0.56, 0.72],
  [7, 'Silva', false, -0.18, -0.7],
  [8, 'Kowalski', false, -0.22, -0.2],
  [6, 'Dubois', false, -0.22, 0.2],
  [11, 'Reyes', false, -0.18, 0.7],
  [9, 'Mensah', false, 0.3, -0.16],
  [10, 'Costa', false, 0.3, 0.16],
];

const SKINS = ['#f1c7a5', '#d9a27c', '#b97a55', '#8d5a3b', '#6b3f2a', '#e8b48f'];
const HAIRS = ['#1d1612', '#3b2a1e', '#6e4a2c', '#c9a46a', '#141414', '#5a3a22'];

export interface Step {
  begin: (s: Sim) => void;
  done: (s: Sim) => boolean;
}

export class Sim {
  t = 0;
  players: Player[] = [];
  ball = { pos: v(0, 0), z: 0, owner: null as string | null, flight: null as Flight | null, spin: 0, inNet: false };
  score = { home: 0, away: 0 };
  homeDir = 1; // +1: home attacks +x
  possession: TeamId = 'home';
  events: DemoEvent[] = [];
  cues: AudioCue[] = [];
  transition: Transition | null = null;
  periods: Period[] = [];
  half = 1;
  cam = { x: -30, y: 2, zoom: 1, targetZoom: 1 };
  netBulge: { t: number; y: number; z: number; side: number } | null = null;
  marks: { t: number; kind: string }[] = [];
  private steps: Step[];
  private stepIdx = -1;
  presserId: string | null = null;

  constructor(steps: Step[]) {
    this.steps = steps;
    let seed = 1;
    const make = (team: TeamId, rows: typeof HOME_433) =>
      rows.forEach(([num, name, gk, bx, by], i) => {
        const id = (team === 'home' ? 'H' : 'A') + num;
        this.players.push({
          id, team, num, name, gk, base: v(bx, by), pos: v(0, 0), vel: v(0, 0), phase: i * 0.7,
          target: null, runSpeed: 7, lean: 0, arms: 0,
          skin: SKINS[(seed * 7) % SKINS.length], hair: HAIRS[(seed * 5) % HAIRS.length], seed: seed++,
        });
      });
    make('home', HOME_433);
    make('away', AWAY_442);
  }

  p(id: string): Player {
    const pl = this.players.find((x) => x.id === id);
    if (!pl) throw new Error('No player ' + id);
    return pl;
  }

  dir(team: TeamId) {
    return team === 'home' ? this.homeDir : -this.homeDir;
  }

  /** Attacking goal x for a team. */
  goalX(team: TeamId) {
    return this.dir(team) * PITCH.halfL;
  }

  slot(p: Player): Vec {
    const d = this.dir(p.team);
    return v(p.base.x * 50 * d, p.base.y * 28 * d);
  }

  placeAtFormation(ballX: number) {
    for (const p of this.players) {
      const s = this.shapeTarget(p, v(ballX, 0));
      p.pos = { ...s };
      p.vel = v(0, 0);
      p.target = null;
      p.lean = 0;
      p.arms = 0;
    }
  }

  shapeTarget(p: Player, ballPos = this.ball.pos): Vec {
    const d = this.dir(p.team);
    const inPoss = this.possession === p.team;
    const b = ballPos;
    if (p.gk) {
      const gx = -d * PITCH.halfL + d * (inPoss ? 9 : 2.5);
      return v(gx, clamp(b.y * 0.12, -2.5, 2.5));
    }
    const spanX = inPoss ? 30 : 21;
    const spanY = inPoss ? 33 : 25;
    const cx = clamp(b.x * 0.62 + d * (inPoss ? 5 : -7), -28, 28);
    const wob = Math.sin(this.t * 0.37 + p.seed * 1.7) * 1.1;
    let x = cx + p.base.x * spanX * d + wob;
    let y = p.base.y * spanY * d + b.y * 0.28 + Math.cos(this.t * 0.29 + p.seed) * 0.9;
    // Defending back line never drops inside its own six-yard box.
    x = clamp(x, -PITCH.halfL + 4, PITCH.halfL - 4);
    y = clamp(y, -PITCH.halfW + 1.5, PITCH.halfW - 1.5);
    return v(x, y);
  }

  log(tag: string, team: TeamId, player: string) {
    this.events.push({ t: this.t, tag, team, player });
  }

  cue(type: AudioCue['type'], amount = 1) {
    this.cues.push({ t: this.t, type, amount });
  }

  get finished() {
    return this.stepIdx >= this.steps.length;
  }

  update(dt: number) {
    // Advance script.
    if (this.stepIdx === -1) {
      this.stepIdx = 0;
      this.steps[0]?.begin(this);
    }
    while (this.stepIdx < this.steps.length && this.steps[this.stepIdx].done(this)) {
      this.stepIdx++;
      if (this.stepIdx < this.steps.length) this.steps[this.stepIdx].begin(this);
    }

    const ball = this.ball;
    // Ball flight.
    if (ball.flight) {
      const f = ball.flight;
      const s = clamp((this.t - f.t0) / f.dur, 0, 1);
      const e = f.kind === 'ground' ? 1 - Math.pow(1 - s, 1.6) : f.kind === 'shot' ? s : s;
      ball.pos = v(lerp(f.from.x, f.to.x, e), lerp(f.from.y, f.to.y, e));
      ball.z = lerp(f.z0, f.z1, e) + (f.apex > 0 ? 4 * f.apex * s * (1 - s) : 0);
      ball.spin += dt * (f.kind === 'shot' ? 30 : 14);
      if (s >= 1) {
        ball.flight = null;
        f.onArrive();
      }
    }

    // Who presses the ball carrier.
    this.presserId = null;
    const owner = ball.owner ? this.p(ball.owner) : null;
    if (owner) {
      let best = Infinity;
      for (const p of this.players) {
        if (p.team === owner.team || p.gk || p.target) continue;
        const dd = len(sub(p.pos, owner.pos));
        if (dd < best) {
          best = dd;
          this.presserId = p.id;
        }
      }
    }

    for (const p of this.players) {
      let tgt: Vec;
      let maxSp: number;
      if (p.target) {
        tgt = p.target;
        maxSp = p.runSpeed;
      } else if (p.id === this.presserId && owner) {
        // Stand goal-side of the carrier.
        tgt = add(owner.pos, v(-this.dir(p.team) * 1.8, 0));
        maxSp = 6.2;
      } else {
        tgt = this.shapeTarget(p);
        maxSp = 5.2;
      }
      const to = sub(tgt, p.pos);
      const dist = len(to);
      const want = dist > 0.05 ? mul(to, Math.min(maxSp, dist * 1.4) / dist) : v(0, 0);
      const k = Math.min(1, dt * 3.2);
      p.vel = add(p.vel, mul(sub(want, p.vel), k));
      p.pos = add(p.pos, mul(p.vel, dt));
      p.phase += len(p.vel) * dt * 1.85;
      if (p.lean !== 0 && !p.target) p.lean *= Math.pow(0.2, dt);
    }

    // Ball at the carrier's feet.
    if (owner && !ball.flight) {
      const sp = len(owner.vel);
      const fwd = sp > 0.4 ? mul(owner.vel, 1 / sp) : v(this.dir(owner.team), 0);
      ball.pos = add(owner.pos, mul(fwd, 0.55 + Math.abs(Math.sin(owner.phase * 0.5)) * 0.35 * Math.min(1, sp / 5)));
      ball.z = 0;
      ball.spin += sp * dt * 3;
    }

    // Camera follows the ball with lag and a little lead in the direction of attack.
    const lead = owner ? this.dir(owner.team) * 5 : 0;
    const cx = clamp(ball.pos.x + lead, -34, 34);
    const cy = clamp(ball.pos.y * 0.45 + 3, -8, 12);
    this.cam.x = lerp(this.cam.x, cx, Math.min(1, dt * 1.35));
    this.cam.y = lerp(this.cam.y, cy, Math.min(1, dt * 1.1));
    this.cam.zoom = lerp(this.cam.zoom, this.cam.targetZoom, Math.min(1, dt * 0.9));

    this.t += dt;
  }

  /** Run the simulation to a given time with a fixed step. */
  runTo(t: number, dt = 1 / 100) {
    while (this.t + dt <= t + 1e-9) this.update(dt);
  }

  clockAt(t: number) {
    let p = this.periods[0];
    for (const q of this.periods) if (q.videoTime <= t) p = q;
    return p ? p.matchClock + (t - p.videoTime) : t;
  }
}

// ---------------------------------------------------------------------------------------------
// Script building blocks

type Tag = { tag: string; team: TeamId; player: string };
export type VecLike = Vec | ((s: Sim) => Vec);
const res = (s: Sim, x: VecLike): Vec => (typeof x === 'function' ? x(s) : x);

/** Point on the passing lane from `from` to `to` that is nearest to `interceptor`. */
export function interceptPoint(fromId: string, toId: string, interceptorId: string) {
  return (s: Sim): Vec => {
    const a = s.ball.owner === fromId ? s.ball.pos : s.p(fromId).pos;
    const b = s.p(toId).pos;
    const c = s.p(interceptorId).pos;
    const ab = sub(b, a);
    const k = clamp(((c.x - a.x) * ab.x + (c.y - a.y) * ab.y) / Math.max(1e-6, ab.x * ab.x + ab.y * ab.y), 0.25, 0.85);
    return add(a, mul(ab, k));
  };
}

/** A position relative to a player at the moment the step begins. */
export function near(id: string, dx: number, dy: number) {
  return (s: Sim): Vec => add(s.p(id).pos, v(dx, dy));
}

export function mark(kind: string): Step {
  return call((s) => s.marks.push({ t: s.t, kind }));
}

export function run(id: string, to: VecLike, speed: number): Step {
  return call((s) => {
    const p = s.p(id);
    p.target = res(s, to);
    p.runSpeed = speed;
  });
}

function emit(s: Sim, tags?: Tag[]) {
  for (const tg of tags ?? []) s.log(tg.tag, tg.team, tg.player);
}

export function wait(dur: number, tags?: Tag[]): Step {
  let until = 0;
  return {
    begin: (s) => {
      until = s.t + dur;
      emit(s, tags);
    },
    done: (s) => s.t >= until,
  };
}

export function call(fn: (s: Sim) => void): Step {
  return { begin: fn, done: () => true };
}

export function dribble(id: string, toLike: VecLike, speed = 6.5, tags?: Tag[]): Step {
  let to: Vec = v(0, 0);
  return {
    begin: (s) => {
      const p = s.p(id);
      to = res(s, toLike);
      s.ball.owner = id;
      p.target = to;
      p.runSpeed = speed;
      emit(s, tags);
    },
    done: (s) => {
      const p = s.p(id);
      if (len(sub(p.pos, to)) < 0.8) {
        p.target = null;
        return true;
      }
      return false;
    },
  };
}

export interface PassOpts {
  target?: VecLike;
  lead?: number;
  speed?: number;
  apex?: number;
  tags?: Tag[];
  arriveTags?: Tag[];
  runSpeed?: number;
}

export function pass(from: string, to: string, o: PassOpts = {}): Step {
  let arrived = false;
  return {
    begin: (s) => {
      arrived = false;
      const passer = s.p(from);
      const recv = s.p(to);
      const start = { ...s.ball.pos };
      const lead = o.lead ?? 2.5;
      const target = o.target ? res(s, o.target) : add(recv.pos, v(s.dir(recv.team) * lead, 0));
      const dist = len(sub(target, start));
      const speed = o.speed ?? (o.apex ? 20 : 17);
      const dur = Math.max(0.45, (dist / speed) * (o.apex ? 1 : 1.25));
      recv.target = target;
      recv.runSpeed = clamp((len(sub(target, recv.pos)) / dur) * 1.08, 2, o.runSpeed ?? 9);
      s.ball.owner = null;
      passer.target = null;
      s.cue('kick', o.apex ? 1 : 0.7);
      emit(s, o.tags);
      s.ball.flight = {
        from: start, to: target, z0: 0, z1: o.apex ? 1.1 : 0, apex: o.apex ?? 0, t0: s.t, dur,
        kind: o.apex ? 'air' : 'ground',
        onArrive: () => {
          arrived = true;
          s.ball.owner = to;
          recv.target = null;
          s.possession = recv.team;
          emit(s, o.arriveTags);
        },
      };
    },
    done: () => arrived,
  };
}

export type ShotOutcome = 'goal' | 'save' | 'wide';

export function shot(id: string, aimY: number, aimZ: number, outcome: ShotOutcome, o: { tags?: Tag[]; saveTags?: Tag[]; deflectTo?: Vec; speed?: number } = {}): Step {
  let finished = false;
  return {
    begin: (s) => {
      finished = false;
      const shooter = s.p(id);
      const team = shooter.team;
      const gx = s.goalX(team);
      const d = s.dir(team);
      const keeper = s.players.find((p) => p.gk && p.team !== team)!;
      const start = { ...s.ball.pos };
      const speed = o.speed ?? 27;
      s.ball.owner = null;
      shooter.target = null;
      s.cue('kick', 1.3);
      s.cue('swell', 1);
      emit(s, o.tags);
      if (outcome === 'goal') {
        const end = v(gx + d * 1.7, aimY);
        const dur = len(sub(end, start)) / speed;
        // Keeper dives the wrong way, too late.
        keeper.target = v(gx - d * 0.8, clamp(aimY * -0.4, -2.5, 2.5));
        keeper.runSpeed = 3;
        keeper.lean = -Math.sign(aimY || 1) * 0.9;
        s.ball.flight = {
          from: start, to: end, z0: 0.2, z1: aimZ, apex: 0.3, t0: s.t, dur, kind: 'shot',
          onArrive: () => {
            finished = true;
            s.ball.inNet = true;
            s.netBulge = { t: s.t, y: aimY, z: aimZ, side: d };
            s.score[team] += 1;
            s.cue('net', 1);
            s.cue('roar', 1);
            s.log('Goal', team, id);
          },
        };
      } else if (outcome === 'save') {
        const end = v(gx - d * 0.9, aimY);
        const dur = len(sub(end, start)) / speed;
        keeper.target = v(gx - d * 1.2, aimY * 0.86);
        keeper.runSpeed = 7;
        keeper.lean = Math.sign(aimY) * 1.15 * (d > 0 ? 1 : -1);
        s.ball.flight = {
          from: start, to: end, z0: 0.2, z1: aimZ, apex: 0.2, t0: s.t, dur, kind: 'shot',
          onArrive: () => {
            s.cue('ooh', 1);
            emit(s, o.saveTags);
            const away = o.deflectTo ?? v(gx + d * 3, aimY + Math.sign(aimY) * 9);
            s.ball.flight = {
              from: { ...s.ball.pos }, to: away, z0: aimZ, z1: 0, apex: 1.8, t0: s.t, dur: 0.9, kind: 'air',
              onArrive: () => {
                finished = true;
                keeper.target = null;
              },
            };
          },
        };
      } else {
        const end = v(gx + d * 4, aimY);
        const dur = len(sub(end, start)) / speed;
        s.ball.flight = {
          from: start, to: end, z0: 0.2, z1: aimZ, apex: 0.6, t0: s.t, dur, kind: 'shot',
          onArrive: () => {
            finished = true;
            s.cue('ooh', 0.8);
          },
        };
      }
    },
    done: () => finished,
  };
}

/** Send players to set-piece positions; ball is placed at `spot` for `taker`. */
export function organize(spotLike: VecLike, taker: string, positionsLike: Record<string, Vec> | ((s: Sim, spot: Vec) => Record<string, Vec>), maxDur = 4, tags?: Tag[]): Step {
  let until = 0;
  let positions: Record<string, Vec> = {};
  return {
    begin: (s) => {
      until = s.t + maxDur;
      const spot = res(s, spotLike);
      positions = typeof positionsLike === 'function' ? positionsLike(s, spot) : positionsLike;
      for (const p of s.players) p.lean = 0;
      s.ball.flight = null;
      s.ball.inNet = false;
      s.ball.owner = null;
      s.ball.pos = { ...spot };
      s.ball.z = 0;
      const tk = s.p(taker);
      tk.target = add(spot, v(-s.dir(tk.team) * 0.6, -0.4 * Math.sign(spot.y || 1)));
      tk.runSpeed = 6;
      s.possession = tk.team;
      for (const [id, pos] of Object.entries(positions)) {
        const p = s.p(id);
        p.target = pos;
        p.runSpeed = 6;
      }
      emit(s, tags);
    },
    done: (s) => {
      if (s.t < until) return false;
      for (const id of Object.keys(positions)) s.p(id).target = null;
      s.ball.owner = taker;
      s.p(taker).target = null;
      return true;
    },
  };
}

export function celebrate(id: string, to: Vec, dur = 4.2): Step {
  let until = 0;
  return {
    begin: (s) => {
      until = s.t + dur;
      const scorer = s.p(id);
      scorer.target = to;
      scorer.runSpeed = 7.5;
      scorer.arms = 1;
      for (const p of s.players) {
        if (p.id === id || p.gk) continue;
        if (p.team === scorer.team) {
          const off = v(((p.seed * 37) % 7) - 3, ((p.seed * 53) % 5) - 2);
          p.target = add(to, mul(off, 0.9));
          p.runSpeed = 5 + (p.seed % 3);
          p.arms = 0.6;
        }
      }
    },
    done: (s) => {
      if (s.t < until) return false;
      for (const p of s.players) {
        p.arms = 0;
        p.target = null;
      }
      return true;
    },
  };
}

export function whistle(long = false): Step {
  return call((s) => s.cue(long ? 'longWhistle' : 'whistle', 1));
}

export function transition(label: string, setup: (s: Sim) => void): Step {
  let applied = false;
  let until = 0;
  return {
    begin: (s) => {
      applied = false;
      until = s.t + 1.4;
      s.transition = { start: s.t, label };
    },
    done: (s) => {
      if (!applied && s.t >= s.transition!.start + 0.55) {
        applied = true;
        setup(s);
      }
      return s.t >= until;
    },
  };
}

/** `fouler` runs into `victim`, who goes down. Logs the foul and blows the whistle. */
export function foul(fouler: string, victim: string, tags?: Tag[]): Step {
  let until = 0;
  let hit = false;
  return {
    begin: (s) => {
      until = s.t + 1.6;
      hit = false;
      const f = s.p(fouler);
      f.target = s.p(victim).pos;
      f.runSpeed = 8.5;
    },
    done: (s) => {
      const f = s.p(fouler);
      const vic = s.p(victim);
      if (!hit) {
        f.target = add(vic.pos, mul(sub(f.pos, vic.pos), 0.15));
        if (len(sub(f.pos, vic.pos)) < 1.1 || s.t > until) {
          hit = true;
          vic.lean = s.dir(vic.team) * 1.35;
          vic.target = { ...vic.pos };
          vic.runSpeed = 0.5;
          f.target = add(f.pos, mul(f.vel, 0.4));
          s.ball.owner = null;
          s.cue('whistle', 1);
          emit(s, tags);
          return true;
        }
      }
      return false;
    },
  };
}

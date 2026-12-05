// Turns scan signals into suggested tags. Every rule combines evidence and explains itself in plain words.
import type { ScanResult, VideoFeatures } from './scan.worker';
import { MAX_BLOBS } from './limits';
import { periodAt } from '../lib/time';
import { Analysis, MatchEvent, PeriodSuggestion, Project, Side, Suggestion, uid } from '../lib/types';

export interface Detection {
  suggestions: Suggestion[];
  periods: PeriodSuggestion[];
  /** Shirt colours as hex, with the team each was matched to. */
  teamColors: { hex: string; side: Side }[];
  /** Share of time the camera spent looking at each team's attacking half, when it could be worked out. */
  territory: { home: number; away: number } | null;
  /** Share of time each team had the ball, when the strong detector followed it. */
  possession: { home: number; away: number } | null;
  excitement: number[];
  camera: number[];
  sideOfCluster: [Side, Side] | null;
}

/** Package a scan and its detection for storing with the project. */
export function toAnalysis(scan: ScanResult, d: Detection, step: number): Analysis {
  return {
    scannedAt: Date.now(),
    step,
    suggestions: d.suggestions,
    periods: d.periods,
    teamColors: d.teamColors,
    teamModel: scan.teams && d.sideOfCluster ? { centers: scan.teams.centers, sides: d.sideOfCluster } : null,
    territory: d.territory,
    possession: d.possession,
    finder: scan.video?.finder ?? null,
    excitement: d.excitement,
    camera: d.camera,
  };
}

const hex = (c: number[]) =>
  '#' +
  c
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

function smooth(x: Float32Array, radius: number) {
  const out = new Float32Array(x.length);
  let acc = 0;
  const q: number[] = [];
  for (let i = 0; i < x.length + radius; i++) {
    if (i < x.length) {
      acc += x[i];
      q.push(x[i]);
    }
    if (q.length > radius * 2 + 1) acc -= q.shift()!;
    const c = i - radius;
    if (c >= 0 && c < x.length) out[c] = acc / q.length;
  }
  return out;
}

/** Loudness above a slowly moving baseline (the 30th percentile of the surrounding minute). */
export function excitement(loud: Float32Array, hop: number) {
  const s = smooth(loud, Math.round(0.4 / hop));
  const base = new Float32Array(s.length);
  const win = Math.round(30 / hop);
  const stride = Math.round(2 / hop);
  for (let i = 0; i < s.length; i += stride) {
    const a = Math.max(0, i - win);
    const b = Math.min(s.length, i + win);
    const part = Array.from(s.subarray(a, b)).sort((x, y) => x - y);
    const v = part[Math.floor(part.length * 0.3)];
    for (let j = i; j < Math.min(s.length, i + stride); j++) base[j] = v;
  }
  return s.map((v, i) => v - base[i]);
}

interface Ctx {
  scan: ScanResult;
  project: Project;
  sideOfCluster: [Side, Side] | null;
  /** Camera position 0 (left end) to 1 (right end) per video sample, per period. */
  camPos: Float32Array | null;
}

export function detect(scan: ScanResult, project: Project): Detection {
  const out: Suggestion[] = [];
  const periods: PeriodSuggestion[] = [];
  const push = (tag: string, time: number, confidence: number, reason: string, team: Side | null = null) =>
    out.push({ id: uid('s'), tag, time: Math.max(0, time), team, confidence: Math.max(0.05, Math.min(0.99, confidence)), reason, status: 'open' });

  // ---------------------------------------------------------------- teams from shirt colours
  let sideOfCluster: [Side, Side] | null = null;
  const teamColors: Detection['teamColors'] = [];
  if (scan.teams) {
    const kit = (side: Side) => {
      const n = parseInt(project.teams[side].color.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const [c0, c1] = scan.teams.colors;
    const straight = d(c0, kit('home')) + d(c1, kit('away'));
    const swapped = d(c0, kit('away')) + d(c1, kit('home'));
    sideOfCluster = straight <= swapped ? ['home', 'away'] : ['away', 'home'];
    scan.teams.colors.forEach((c, i) => teamColors.push({ hex: hex(c), side: sideOfCluster![i] }));
  }

  const v = scan.video;
  const a = scan.audio;
  const tOfV = (i: number) => (v ? v.t0 + i * v.step : 0);
  const vIndex = (t: number) => (v ? Math.max(0, Math.min(v.grass.length - 1, Math.round((t - v.t0) / v.step))) : 0);

  // ---------------------------------------------------------------- camera position from accumulated pan
  let camPos: Float32Array | null = null;
  if (v) {
    const raw = new Float32Array(v.pan.length);
    let x = 0;
    for (let i = 0; i < v.pan.length; i++) {
      // A hard cut breaks the chain; start a new segment.
      if (v.cut[i] > 0.35) x = 0;
      x += v.pan[i] * v.step;
      raw[i] = x;
    }
    // Normalise within each stretch between cuts by its own range.
    camPos = new Float32Array(raw.length);
    let s = 0;
    for (let i = 1; i <= raw.length; i++) {
      if (i === raw.length || v.cut[i] > 0.35) {
        const seg = raw.subarray(s, i);
        const lo = Math.min(...seg);
        const hi = Math.max(...seg);
        const span = hi - lo;
        for (let j = s; j < i; j++) camPos[j] = span > 0.6 ? (raw[j] - lo) / span : 0.5;
        s = i;
      }
    }
  }
  const ctx: Ctx = { scan, project, sideOfCluster, camPos };

  // ---------------------------------------------------------------- how much the players are moving
  // Camera-compensated movement in player heights per second. Low for a while means play has stopped.
  const motion = v ? playerMotion(v) : null;
  const motionLive = motion
    ? percentile(
        Array.from(motion).filter((x) => Number.isFinite(x)),
        0.6,
      )
    : 0;

  // ---------------------------------------------------------------- kick-offs from team line-ups
  const kickoffs: { t: number; leftCluster: number; kicker: number | null }[] = [];
  const trained = v ? v.finder !== 'shapes' : false;
  if (v && scan.teams) {
    let lastK = -999;
    let runStart = -1;
    let runLeft = 0;
    for (let i = 0; i < v.count.length; i++) {
      if (v.count[i] < (trained ? 6 : 10) || v.grass[i] < 0.4) {
        runStart = -1;
        continue;
      }
      // Best vertical split of the picture: how cleanly does it put one team on each side?
      const pts: [number, number][] = [];
      for (let j = 0; j < v.count[i]; j++) {
        const k = i * MAX_BLOBS + j;
        if (v.team[k] >= 0) pts.push([v.bx[k], v.team[k]]);
      }
      pts.sort((p, q) => p[0] - q[0]);
      const n0 = pts.filter((p) => p[1] === 0).length;
      const n1 = pts.length - n0;
      let best = 0;
      let bestLeft = 0;
      let splitX = 0;
      let l0 = 0;
      let l1 = 0;
      for (let j = 0; j < pts.length - 1; j++) {
        if (pts[j][1] === 0) l0++;
        else l1++;
        const a = (l0 / n0 + (n1 - l1) / n1) / 2; // team 0 left
        const b = (l1 / n1 + (n0 - l0) / n0) / 2; // team 1 left
        const x = (pts[j][0] + pts[j + 1][0]) / 2;
        if (a > best) [best, bestLeft, splitX] = [a, 0, x];
        if (b > best) [best, bestLeft, splitX] = [b, 1, x];
      }
      // At a kick-off the camera looks at the halfway line, so the split sits near the middle.
      const few = trained ? 3 : 4;
      const sep = n0 < few || n1 < few || n0 + n1 < (trained ? 6 : 10) || splitX < 0.25 || splitX > 0.75 ? 0 : best;
      const left = bestLeft;
      // Players stand still for a kick-off; with the trained detector we can check.
      // With only a few players in view, insist that they are standing still.
      const still = !motion || !trained || (n0 + n1 >= 10 ? !(motion[i] > motionLive * 1.5) : motion[i] <= motionLive * 0.6);
      if (sep <= (trained ? 0.9 : 0.93) || !still || (runStart >= 0 && left !== runLeft)) {
        runStart = -1;
        continue;
      }
      if (runStart < 0) {
        runStart = i;
        runLeft = left;
      }
      const t = tOfV(runStart);
      if ((i - runStart + 1) * v.step >= (trained ? 1 : 0.75) && t - lastK > 30) {
        // The side kicking off has two players on the centre spot; the other side waits outside the circle.
        // The camera frames the centre spot, so look for the players nearest the middle of the line-up.
        const ys: number[] = [];
        const ppl: { x: number; y: number; team: number }[] = [];
        for (let j = 0; j < v.count[runStart]; j++) {
          const k = runStart * MAX_BLOBS + j;
          if (v.team[k] < 0) continue;
          ys.push(v.by[k]);
          ppl.push({ x: v.bx[k], y: v.by[k], team: v.team[k] });
        }
        const midY = percentile(ys, 0.5);
        const near = ppl.map((q) => ({ d: Math.hypot(q.x - splitX, (q.y - midY) * 0.56), team: q.team })).sort((p, q) => p.d - q.d);
        const kicker = near.length >= 2 && near[0].team === near[1].team ? near[0].team : (near[0]?.team ?? null);
        kickoffs.push({ t, leftCluster: left, kicker });
        lastK = t;
      }
    }
  }

  // ---------------------------------------------------------------- whistles
  const whistles: { t: number; len: number; blasts: number }[] = [];
  if (a) {
    const blasts: { t: number; end: number }[] = [];
    let start = -1;
    let sum = 0;
    for (let i = 0; i <= a.whistle.length; i++) {
      const on = i < a.whistle.length && a.whistle[i] > 0.3;
      if (on) {
        if (start < 0) {
          start = i;
          sum = 0;
        }
        sum += a.whistle[i];
      } else if (start >= 0) {
        const n = i - start;
        if (n >= 3 && sum / n > 0.5) blasts.push({ t: start * a.hop, end: i * a.hop });
        start = -1;
      }
    }
    // Blasts less than half a second apart are one signal: half-time is often short, short, long.
    for (const b of blasts) {
      const last = whistles[whistles.length - 1];
      if (last && b.t - (last.t + last.len) < 0.5) {
        last.len = b.end - last.t;
        last.blasts++;
      } else whistles.push({ t: b.t, len: b.end - b.t, blasts: 1 });
    }
  }

  // ---------------------------------------------------------------- crowd reactions: goals and chances
  const goalTimes: number[] = [];
  if (a) {
    const ex = excitement(a.loud, a.hop);
    const hop = a.hop;
    let i = 0;
    while (i < ex.length) {
      if (ex[i] < 4) {
        i++;
        continue;
      }
      // Find the end of this loud stretch and its peak.
      let j = i;
      let peak = i;
      while (j < ex.length && ex[j] > 3) {
        if (ex[j] > ex[peak]) peak = j;
        j++;
      }
      const loudFor = (j - i) * hop;
      const height = ex[peak];
      // Onset: walk back from the peak to where the rise began.
      let on = peak;
      while (on > 0 && ex[on - 1] > height * 0.35 && peak - on < 6 / hop) on--;
      const t = on * hop;
      let sustained = 0;
      for (let k = peak; k < ex.length && ex[k] > height * 0.6; k++) sustained += hop;
      const evidence = goalEvidence(ctx, t);
      if (height > 10 && (sustained > 2.5 || loudFor > 4.5)) {
        const conf = 0.55 + Math.min(0.3, (height - 10) / 25) + evidence.score;
        push('Goal', t - 1, conf, `Crowd roar ${height.toFixed(0)} dB above normal for ${sustained.toFixed(0)} s${evidence.text}`, attackingTeam(ctx, t));
        goalTimes.push(t);
        push('Shot', t - 1.5, 0.5, 'The shot that led to the roar', attackingTeam(ctx, t));
        // Celebrations and the restart follow; nothing in the next stretch is a new chance.
        i = Math.max(j, peak + Math.round(8 / hop));
        continue;
      } else if (height > 4 && loudFor > 0.5) {
        const conf = 0.3 + Math.min(0.4, (height - 4) / 12);
        push('Shot', t, conf, `Crowd rose ${height.toFixed(0)} dB for ${loudFor.toFixed(1)} s, typical of a chance`, attackingTeam(ctx, t));
      }
      i = Math.max(j, i + 1);
    }
  }

  // ---------------------------------------------------------------- kick-offs: period starts or restarts after goals
  const longWhistles = whistles.filter((w) => w.len >= 0.8 || w.blasts >= 3);
  const restartWhistles = new Set<(typeof whistles)[number]>();
  const periodTimes: number[] = [];
  const kickerSide = (k: (typeof kickoffs)[number]): Side | null => (k.kicker !== null && sideOfCluster ? sideOfCluster[k.kicker] : null);
  let periodStart = 0;
  kickoffs.forEach((k, idx) => {
    // The referee whistles once the teams are set, a few seconds after they line up.
    const blow = whistles.find((w) => w.t > k.t - 1 && w.t < k.t + 12);
    const t = blow ? blow.t : k.t;
    const prev = idx > 0 ? kickoffs[idx - 1].t : 0;
    const halfTime = longWhistles.some((w) => w.t > prev && w.t < k.t && k.t - w.t < 900);
    // The most recent goal heard before this line-up, with no other kick-off in between.
    const goal = [...goalTimes].reverse().find((g) => g < k.t && k.t - g < 180 && !kickoffs.some((o) => o !== k && o.t > g && o.t < k.t));
    const kicking = kickerSide(k);
    if (goal !== undefined && !halfTime) {
      // The restart after a goal we heard. The side kicking off conceded it.
      if (blow) restartWhistles.add(blow);
      if (kicking) {
        const g = out.find((x) => x.tag === 'Goal' && Math.abs(x.time - (goal - 1)) < 1.5);
        if (g && g.team !== (kicking === 'home' ? 'away' : 'home')) {
          g.team = kicking === 'home' ? 'away' : 'home';
          g.reason += `; ${kicking === 'home' ? 'home' : 'away'} side kicked off after it`;
        }
      }
      return;
    }
    // No roar to go on (an amateur match, or no crowd). A kick-off with live play before it, long before
    // half-time could be due, is the restart after a goal.
    const playedBefore = k.t - Math.max(prev, periodStart);
    const firstLook = idx === 0 && k.t < 20;
    if (!halfTime && !firstLook && playedBefore > 25 && k.t - periodStart < 2400 && (idx > 0 || k.t > 60)) {
      if (blow) restartWhistles.add(blow);
      const scorer: Side | null = kicking ? (kicking === 'home' ? 'away' : 'home') : null;
      const gt = goalMomentBefore(k.t);
      push(
        'Goal',
        gt,
        kicking ? 0.6 : 0.45,
        `Both teams lined up for a kick-off at ${clock(k.t)} with play before it${kicking ? `, and ${kicking === 'home' ? 'the home' : 'the away'} side kicked off` : ''}: a goal was scored just before`,
        scorer,
      );
      goalTimes.push(gt + 1);
      return;
    }
    periodStart = k.t;
    periodTimes.push(t);
  });
  periodTimes.sort((x, y) => x - y);
  // A line-up with play before it (and no 1st-half line-up found) starts a later period.
  const offset = periodTimes.length && periodTimes[0] > 20 ? 1 : 0;
  periodTimes.forEach((t, i) => {
    const labels = ['1st half', '2nd half', 'Extra time', 'Extra time, 2nd half'];
    const idx = i + offset;
    periods.push({
      id: uid('ps'),
      label: labels[Math.min(idx, 3)],
      time: t,
      matchClock: [0, 2700, 5400, 6300][Math.min(idx, 3)],
      reason: 'Both teams lined up in their own halves for the kick-off',
    });
  });

  // ---------------------------------------------------------------- the ball: shots and possession
  let possession: { home: number; away: number } | null = null;
  if (v && v.ballX.some((x) => x >= 0)) {
    // A "ball" that sits in the same spot for two seconds is a penalty spot or a mark on a board.
    const still = Math.round(2 / v.step);
    for (let i = 0; i + still <= v.ballX.length; i++) {
      let same = true;
      for (let j = i + 1; j < i + still && same; j++) same = v.ballX[j] >= 0 && Math.abs(v.ballX[j] - v.ballX[i]) < 0.004 && Math.abs(v.ballY[j] - v.ballY[i]) < 0.004;
      if (same && v.ballX[i] >= 0) for (let j = i; j < i + still; j++) v.ballX[j] = v.ballY[j] = -1;
    }
    let home = 0;
    let away = 0;
    let last = -1;
    for (let i = 0; i < v.ballX.length; i++) {
      if (v.ballX[i] < 0) continue;
      // Whoever is nearest the ball has it, if they are close enough.
      let best = Infinity;
      let team = -1;
      for (let j = 0; j < v.count[i]; j++) {
        const k = i * MAX_BLOBS + j;
        const d = Math.hypot(v.bx[k] - v.ballX[i], (v.by[k] - v.ballY[i]) * 0.56) / Math.max(0.02, v.bh[k]);
        if (d < best) [best, team] = [d, v.team[k]];
      }
      if (best < 1.2 && team >= 0 && sideOfCluster) sideOfCluster[team] === 'home' ? home++ : away++;
      // A shot: the ball flies fast towards the end of the pitch the camera is looking at.
      if (last >= 0 && i - last <= Math.round(1.5 / v.step)) {
        const dt = (i - last) * v.step;
        const panShift = v.pan.slice(last + 1, i + 1).reduce((p, q) => p + q, 0) * v.step;
        const vx = (v.ballX[i] - v.ballX[last] + panShift) / dt;
        const vy = (v.ballY[i] - v.ballY[last]) / dt;
        const pos = camPos ? camPos[i] : 0.5;
        const towardEnd = (pos > 0.65 && vx > 0) || (pos < 0.35 && vx < 0);
        if (towardEnd && Math.hypot(vx, vy * 0.56) > 0.22) {
          const t = tOfV(last);
          push(
            'Shot',
            t,
            0.35 + Math.min(0.2, Math.hypot(vx, vy) / 3),
            `The ball was struck hard towards the ${vx > 0 ? 'right' : 'left'}-hand goal`,
            teamAttacking(ctx, t, vx > 0 ? 'right' : 'left'),
          );
        }
      }
      last = i;
    }
    if (home + away >= 20) possession = { home: home / (home + away), away: away / (home + away) };
  }

  // ---------------------------------------------------------------- whistles: fouls and free kicks
  for (const w of whistles) {
    if (restartWhistles.has(w) || periods.some((p) => Math.abs(p.time - w.t) < 1)) continue;
    // Whistles inside a goal celebration confirm the goal; they are not fouls.
    if (goalTimes.some((g) => w.t > g - 2 && w.t < g + 12)) continue;
    const still = stillFor(ctx, w.t + 0.5, 15);
    if (longWhistles.includes(w)) continue; // long or repeated blasts end a period
    const conf = 0.45 + Math.min(0.3, still / 15);
    push('Foul', w.t - 0.5, conf, `Referee's whistle${still > 2 ? `, then play stopped for ${still.toFixed(0)} s` : ''}`);
    if (still > 2.5) {
      const restart = w.t + 0.5 + still;
      // A chance right after the restart is a direct free kick.
      push('Free kick', restart, 0.35 + Math.min(0.3, still / 20), `Play restarted ${still.toFixed(0)} s after the whistle`, attackingTeam(ctx, restart));
    }
  }

  // ---------------------------------------------------------------- set pieces after chances
  for (const s of out.filter((x) => x.tag === 'Shot')) {
    if (goalTimes.some((g) => Math.abs(g - s.time) < 5)) continue;
    const pause = stillFor(ctx, s.time + 2, 20);
    if (pause < 3) continue;
    const restart = s.time + 2 + pause;
    if (goalTimes.some((g) => restart > g - 2 && restart < g + 40)) continue;
    const tight = clustering(ctx, restart - 0.5);
    if (tight !== null && tight < 0.17) {
      push('Corner', restart, 0.4 + (0.17 - tight) * 2, `Play stopped after the chance, then players crowded one area for the restart`, s.team);
    }
  }

  // ---------------------------------------------------------------- fast breaks from camera speed
  if (v) {
    const sp = smooth(v.pan, Math.round(0.75 / v.step));
    let i = 0;
    while (i < sp.length) {
      if (Math.abs(sp[i]) < 0.12) {
        i++;
        continue;
      }
      const dir = Math.sign(sp[i]);
      let j = i;
      while (j < sp.length && Math.sign(sp[j]) === dir && Math.abs(sp[j]) > 0.07) j++;
      const dur = (j - i) * v.step;
      // With the trained detector, a real break also has players sprinting, not just the camera turning.
      const run = motion ? Array.from(motion.subarray(i, j)).filter((x) => Number.isFinite(x)) : [];
      const sprint = !motion || !trained || (run.length > 0 && run.reduce((p, q) => p + q, 0) / run.length > motionLive * 1.1);
      if (dur >= 2.5 && sprint) {
        const t = tOfV(i);
        const team = teamAttacking(ctx, t, dir > 0 ? 'right' : 'left');
        const speed = Math.max(...Array.from(sp.subarray(i, j), Math.abs));
        push('Counter', t - 0.5, 0.35 + Math.min(0.35, dur / 12 + speed / 2), `Camera swept ${dir > 0 ? 'right' : 'left'} for ${dur.toFixed(0)} s: a fast break`, team);
        push('Ball won', t - 1.5, 0.3, 'Possession probably changed just before the fast break', team);
      }
      i = j + 1;
    }
  }

  // ---------------------------------------------------------------- merge, then compare with existing clips
  out.sort((x, y) => x.time - y.time);
  const merged: Suggestion[] = [];
  for (const s of out) {
    const prev = merged.find((m) => m.tag === s.tag && Math.abs(m.time - s.time) < 6);
    if (prev) {
      if (s.confidence > prev.confidence) Object.assign(prev, { ...s, id: prev.id });
      continue;
    }
    merged.push(s);
  }
  for (const s of merged) {
    const tag = project.tags.find((t) => t.name.toLowerCase() === s.tag.toLowerCase());
    if (!tag) continue;
    const hit = project.events.find((e: MatchEvent) => e.tagId === tag.id && Math.abs(e.time - s.time) < 8);
    if (hit) {
      s.status = 'duplicate';
      s.eventId = hit.id;
    }
  }

  // ---------------------------------------------------------------- territory: where the camera looked
  let territory: Detection['territory'] = null;
  if (v && camPos) {
    let home = 0;
    let away = 0;
    for (let i = 0; i < camPos.length; i++) {
      if (v.grass[i] < 0.4 || Math.abs(camPos[i] - 0.5) < 0.15) continue;
      const team = teamAttacking(ctx, tOfV(i), camPos[i] > 0.5 ? 'right' : 'left');
      if (team === 'home') home++;
      if (team === 'away') away++;
    }
    if (home + away > 20) territory = { home: home / (home + away), away: away / (home + away) };
  }

  // ---------------------------------------------------------------- per-second series for charts
  const excitementPerSec: number[] = [];
  if (a) {
    const ex = excitement(a.loud, a.hop);
    const per = Math.round(1 / a.hop);
    for (let i = 0; i < ex.length; i += per) {
      let m = -99;
      for (let j = i; j < Math.min(ex.length, i + per); j++) m = Math.max(m, ex[j]);
      excitementPerSec.push(Math.round(m * 10) / 10);
    }
  }
  const cameraPerSec: number[] = [];
  if (v && camPos) {
    for (let t = 0; t < scan.duration; t += 1) {
      const i = vIndex(t);
      // -1 marks close-ups and cutaways, where the camera position means nothing.
      cameraPerSec.push(v.grass[i] < 0.4 ? -1 : Math.round(camPos[i] * 100) / 100);
    }
  }

  return { suggestions: merged, periods, teamColors, territory, possession, excitement: excitementPerSec, camera: cameraPerSec, sideOfCluster };

  // ---------------------------------------------------------------- helpers using the scan

  /** The likely moment of a goal before a restart: the last time play was at one end of the pitch. */
  function goalMomentBefore(t: number) {
    if (!v || !camPos) return Math.max(0, t - 40);
    for (let i = vIndex(t - 8); i > vIndex(t - 150); i--) {
      if (v.grass[i] > 0.4 && (camPos[i] > 0.75 || camPos[i] < 0.25)) return Math.max(0, tOfV(i) - 1);
    }
    return Math.max(0, t - 40);
  }

  function clock(t: number) {
    const m = Math.floor(t / 60);
    const sec = Math.floor(t % 60);
    return `${m}:${String(sec).padStart(2, '0')}`;
  }

  /** Which team attacks toward the given side of the picture at time t. */
  function teamAttacking(c: Ctx, t: number, side: 'left' | 'right'): Side | null {
    // 1. A kick-off line-up in this period: the team standing on the left attacks right.
    //    Before the first line-up found, the teams had the other ends (they swap at half-time).
    const before = [...kickoffs].reverse().find((k) => k.t <= t + 1);
    const ko = before ?? kickoffs[0];
    if (ko && c.sideOfCluster) {
      const leftCluster = before ? ko.leftCluster : 1 - ko.leftCluster;
      const leftTeam = c.sideOfCluster[leftCluster];
      const rightTeam: Side = leftTeam === 'home' ? 'away' : 'home';
      return side === 'right' ? leftTeam : rightTeam;
    }
    // 2. The user's own attacking tags in the same period vote on direction.
    const per = periodAt(t, c.project.periods);
    const attackTags = new Set(c.project.tags.filter((x) => ['goal', 'shot', 'corner', 'counter'].includes(x.name.toLowerCase())).map((x) => x.id));
    let homeRight = 0;
    for (const e of c.project.events) {
      if (!attackTags.has(e.tagId) || periodAt(e.time, c.project.periods)?.id !== per?.id) continue;
      const pos = camAt(c, e.time);
      if (pos === null || Math.abs(pos - 0.5) < 0.15) continue;
      const right = pos > 0.5;
      homeRight += (e.team === 'home') === right ? 1 : -1;
    }
    if (homeRight === 0) return null;
    const homeSide = homeRight > 0 ? 'right' : 'left';
    return side === homeSide ? 'home' : 'away';
  }

  function attackingTeam(c: Ctx, t: number): Side | null {
    const pos = camAt(c, t);
    if (pos === null || Math.abs(pos - 0.5) < 0.12) return null;
    return teamAttacking(c, t, pos > 0.5 ? 'right' : 'left');
  }

  function camAt(c: Ctx, t: number) {
    if (!c.camPos || !v) return null;
    return c.camPos[vIndex(t)];
  }

  /** Seconds after t during which the camera barely moved (play stopped). */
  function stillFor(_c: Ctx, t: number, max: number) {
    if (!v) return 0;
    let i = vIndex(t);
    const start = i;
    while (i < v.pan.length && Math.abs(v.pan[i]) < 0.06 && (i - start) * v.step < max) i++;
    return (i - start) * v.step;
  }

  /** Spread of players across the picture at t (lower = bunched together), or null without picture data. */
  function clustering(_c: Ctx, t: number) {
    if (!v) return null;
    const i = vIndex(t);
    const xs: number[] = [];
    for (let j = 0; j < v.count[i]; j++) xs.push(v.bx[i * MAX_BLOBS + j]);
    if (xs.length < 8) return null;
    const m = xs.reduce((p, q) => p + q, 0) / xs.length;
    return Math.sqrt(xs.reduce((p, q) => p + (q - m) ** 2, 0) / xs.length);
  }

  /** Close-ups, replays and stopped play after a roar all point to a goal. */
  function goalEvidence(_c: Ctx, t: number) {
    if (!v) return { score: 0, text: '' };
    const i0 = vIndex(t);
    const i1 = vIndex(t + 40);
    let close = 0;
    let cuts = 0;
    for (let i = i0; i <= i1; i++) {
      if (v.grass[i] < 0.35) close += v.step;
      if (v.cut[i] > 0.35) cuts++;
    }
    const parts: string[] = [];
    let score = 0;
    if (close > 4) {
      score += 0.1;
      parts.push('close-ups');
    }
    if (cuts >= 3) {
      score += 0.08;
      parts.push('replays');
    }
    const whistleAfter = whistles.find((w) => w.t > t + 10 && w.t < t + 120);
    if (whistleAfter) {
      score += 0.05;
      parts.push('a restart whistle');
    }
    return { score, text: parts.length ? `, followed by ${parts.join(' and ')}` : '' };
  }
}

function percentile(xs: number[], q: number) {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

/**
 * How fast the players move between samples, after taking the camera's turn out, in player heights per
 * second. Each player is matched to the nearest player of the same team in the previous sample.
 */
export function playerMotion(v: VideoFeatures): Float32Array {
  const n = v.count.length;
  const out = new Float32Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    if (v.count[i] < 4 || v.count[i - 1] < 4 || v.cut[i] > 0.35) continue;
    const shift = -v.pan[i] * v.step;
    const speeds: number[] = [];
    for (let j = 0; j < v.count[i]; j++) {
      const k = i * MAX_BLOBS + j;
      let best = Infinity;
      for (let q = 0; q < v.count[i - 1]; q++) {
        const kq = (i - 1) * MAX_BLOBS + q;
        if (v.team[k] >= 0 && v.team[kq] >= 0 && v.team[k] !== v.team[kq]) continue;
        const d = Math.hypot(v.bx[k] - (v.bx[kq] + shift), (v.by[k] - v.by[kq]) * 0.5625);
        if (d < best) best = d;
      }
      if (best < 0.06) speeds.push(best / Math.max(0.02, v.bh[k]) / v.step);
    }
    if (speeds.length >= 4) out[i] = percentile(speeds, 0.6);
  }
  return out;
}

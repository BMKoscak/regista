// The scripted passage of play for the demo match: Riverside (home, blue) v Northgate (away, yellow).
import {
  Sim, Step, Vec, call, celebrate, dribble, foul, interceptPoint, mark, near, organize, pass, run, shot,
  transition, wait, whistle,
} from './sim';

const v = (x: number, y: number): Vec => ({ x, y });
const H = 'home' as const;
const A = 'away' as const;

export const TEAMS = {
  home: { name: 'Riverside', short: 'RIV', shirt: '#4DA8FF', shorts: '#F2F5F3', socks: '#4DA8FF', gk: '#2ED3B7' },
  away: { name: 'Northgate', short: 'NGU', shirt: '#FFD23F', shorts: '#1B2440', socks: '#FFD23F', gk: '#9B7BFF' },
};

function setupFirstHalf(s: Sim) {
  s.homeDir = 1;
  s.possession = 'home';
  s.periods = [{ label: '1st half', videoTime: 0, matchClock: 23 * 60 + 10 }];
  s.placeAtFormation(-40);
  const gk = s.p('H1');
  gk.pos = v(-47, 3);
  s.ball.owner = 'H1';
  s.ball.pos = v(-46.4, 3);
  s.cam.x = -30;
  s.cam.y = 3;
}

function setupSecondHalf(s: Sim) {
  s.homeDir = -1; // ends swapped: home now attacks -x
  s.half = 2;
  s.possession = 'away';
  s.periods.push({ label: '2nd half', videoTime: s.t, matchClock: 45 * 60 });
  s.netBulge = null;
  s.ball.inNet = false;
  s.ball.flight = null;
  // Kick-off line-up: everyone in their own half, the defending side outside the centre circle.
  for (const p of s.players) {
    const d = s.dir(p.team);
    const depth = p.gk ? 50 : 2 + ((1 - p.base.x) / 2) * 32 + (p.team === 'home' ? 8 : 0);
    p.pos = v(-d * depth, p.gk ? 0 : p.base.y * 30 * d);
    p.vel = v(0, 0);
    p.target = null;
    p.lean = 0;
    p.arms = 0;
  }
  const a9 = s.p('A9');
  a9.pos = v(-0.5, 0.6);
  const a10 = s.p('A10');
  a10.pos = v(-1.2, -2.2);
  s.ball.owner = 'A9';
  s.ball.pos = v(0, 0);
  s.cam.x = 0;
  s.cam.y = 0;
}

export function buildScript(): Step[] {
  return [
    call(setupFirstHalf),
    // Riverside build up from the back.
    wait(0.9, [{ tag: 'Build-up', team: H, player: 'H1' }]),
    pass('H1', 'H4', { lead: 0 }),
    dribble('H4', near('H4', 8, -2), 4.8),
    pass('H4', 'H6', { lead: 1 }),
    pass('H6', 'H5', { lead: 1 }),
    pass('H5', 'H3', { lead: 6 }),
    // Northgate's right midfielder presses the full-back.
    run('A7', near('H3', 2.5, -1), 7.5),
    dribble('H3', near('H3', 5, 1), 4.2, [{ tag: 'Press', team: A, player: 'A7' }]),
    // Forced pass inside is cut out.
    pass('H3', 'A8', {
      target: interceptPoint('H3', 'H10', 'A8'),
      speed: 15,
      runSpeed: 9.5,
      arriveTags: [
        { tag: 'Ball lost', team: H, player: 'H3' },
        { tag: 'Ball won', team: A, player: 'A8' },
        { tag: 'Counter', team: A, player: 'A8' },
      ],
    }),
    dribble('A8', near('A8', -9, -3), 7),
    run('A9', v(-33, 5), 9),
    pass('A8', 'A9', { target: v(-33, 5), speed: 19 }),
    dribble('A9', v(-39.5, 3), 7),
    shot('A9', -2.3, 0.9, 'save', {
      tags: [{ tag: 'Shot', team: A, player: 'A9' }],
      saveTags: [{ tag: 'Save', team: H, player: 'H1' }],
      deflectTo: v(-56, -10),
    }),
    wait(0.5),
    // Corner from the near side.
    organize(v(-52.1, -33.6), 'A11', {
      A9: v(-46, -2), A10: v(-45, 3), A5: v(-47.2, 0.8), A8: v(-41.5, -6), A6: v(-40, 8), A7: v(-44, 9),
      A2: v(-20, -15), A3: v(-18, 14), A4: v(-15, 0), A1: v(44, 0),
      H4: v(-47.2, -1.2), H5: v(-46.6, 2.3), H2: v(-49.6, -4), H3: v(-48.6, 4.5), H6: v(-44, 0.2),
      H8: v(-42, -5), H10: v(-40.5, 6), H9: v(-9, 2), H7: v(-19, -22), H11: v(-12, 16), H1: v(-51.6, 0.5),
    }, 4.6),
    wait(0.5),
    pass('A11', 'H5', {
      target: v(-46.2, 1.6), apex: 7, speed: 21,
      tags: [{ tag: 'Corner', team: A, player: 'A11' }],
      arriveTags: [{ tag: 'Ball won', team: H, player: 'H5' }],
    }),
    // Headed clear to the right winger: Riverside break.
    pass('H5', 'H7', {
      target: v(-12, -24), apex: 13, speed: 25,
      arriveTags: [{ tag: 'Counter', team: H, player: 'H7' }],
    }),
    run('H9', v(36, 0.5), 7.8),
    run('H11', v(33, 13), 7.6),
    dribble('H7', v(23, -22.5), 8.2),
    mark('cross'),
    pass('H7', 'H9', { target: v(40.6, 0.4), apex: 2.4, speed: 23, runSpeed: 9.5 }),
    shot('H9', -1.9, 0.55, 'goal', { tags: [{ tag: 'Shot', team: H, player: 'H9' }] }),
    celebrate('H9', v(50, -31.5), 4.4),
    wait(1.0),
    whistle(true), // half-time
    wait(2.0),
    transition('2nd half', setupSecondHalf),

    // Second half: Northgate kick off and attack +x now.
    wait(1.6),
    whistle(),
    wait(0.5),
    pass('A9', 'A6', { lead: 0 }),
    wait(0.4, [{ tag: 'Build-up', team: A, player: 'A6' }]),
    pass('A6', 'A11', { lead: 3 }),
    dribble('A11', near('A11', 6, -1), 6),
    pass('A11', 'A10', { lead: 2.5 }),
    foul('H6', 'A10', [{ tag: 'Foul', team: H, player: 'H6' }]),
    wait(1.5),
    organize((s) => ({ ...s.p('A10').pos }), 'A10', (_s, spot) => {
      const gx = 52.5;
      const dx = gx - spot.x;
      const dy = 0 - spot.y;
      const dl = Math.hypot(dx, dy);
      const ux = dx / dl;
      const uy = dy / dl;
      const wall = (k: number): Vec => v(spot.x + ux * 9.15 - uy * k, spot.y + uy * 9.15 + ux * k);
      return {
        H6: wall(-1.4), H8: wall(-0.47), H10: wall(0.47), H9: wall(1.4),
        H4: v(45, -6), H5: v(45.5, 5), H2: v(46, -12), H3: v(44, 11), H7: v(30, -18), H11: v(28, 16),
        H1: v(51.4, -0.8),
        A9: v(44, -3), A11: v(43, 6), A5: v(41, 1), A8: v(spot.x + 4, spot.y - 6), A7: v(38, -14),
      };
    }, 4.2),
    wait(0.6),
    shot('A10', 4.7, 1.7, 'wide', {
      speed: 25,
      tags: [
        { tag: 'Free kick', team: A, player: 'A10' },
        { tag: 'Shot', team: A, player: 'A10' },
      ],
    }),
    wait(1.0),
    // Goal kick: Northgate press high and win it.
    organize(v(47, -2.5), 'H1', {
      H4: v(44.5, -13), H5: v(44, 12), H6: v(35.5, 1.5), H2: v(36, -24), H3: v(37, 24),
      H8: v(28, -8), H10: v(27, 9), H9: v(14, 0), H7: v(16, -20), H11: v(16, 19),
      A9: v(38.5, -8.5), A10: v(37, 8), A8: v(31, -4), A6: v(28, 6), A7: v(30, -18), A11: v(29, 18),
    }, 3.6),
    pass('H1', 'H4', { lead: 0 }),
    run('A9', near('H4', -1.5, 0.8), 7.5),
    wait(0.45, [{ tag: 'Press', team: A, player: 'A9' }]),
    mark('press'),
    run('A8', interceptPoint('H4', 'H6', 'A8'), 8),
    pass('H4', 'H6', {
      target: interceptPoint('H4', 'H6', 'A8'),
      speed: 14,
      runSpeed: 9.5,
      arriveTags: [
        { tag: 'Ball lost', team: H, player: 'H4' },
        { tag: 'Ball won', team: A, player: 'A8' },
      ],
    }),
    pass('A8', 'A10', { target: v(40.5, 4), speed: 17, runSpeed: 9 }),
    dribble('A10', v(43.5, 3), 5.5),
    shot('A10', 2.4, 0.35, 'goal', { tags: [{ tag: 'Shot', team: A, player: 'A10' }] }),
    celebrate('A10', v(43, 30), 4.6),
    // Cut to Riverside's kick-off after conceding.
    transition('Kick-off', (sim) => {
      const pos = lineUp(sim, 'home');
      for (const p of sim.players) {
        p.pos = { ...pos[p.id] };
        p.vel = v(0, 0);
        // Hold the line-up until the whistle.
        p.target = { ...pos[p.id] };
        p.lean = 0;
        p.arms = 0;
      }
      sim.possession = 'home';
      sim.netBulge = null;
      sim.ball.inNet = false;
      sim.ball.flight = null;
      sim.ball.owner = 'H9';
      sim.ball.pos = v(0, 0);
      sim.cam.x = 0;
      sim.cam.y = 0;
    }),
    wait(1.6),
    whistle(),
    call((sim) => sim.players.forEach((p) => (p.target = null))),
    wait(0.4),
    pass('H9', 'H8', { lead: 0 }),
    wait(1.4),
  ];
}

/** Kick-off positions: both teams in their own half, the side not kicking off outside the centre circle. */
function lineUp(s: Sim, kicking: 'home' | 'away'): Record<string, Vec> {
  const out: Record<string, Vec> = {};
  for (const p of s.players) {
    const d = s.dir(p.team);
    const depth = p.gk ? 50 : 3 + ((1 - p.base.x) / 2) * 30 + (p.team === kicking ? 0 : 7);
    out[p.id] = v(-d * depth, p.gk ? 0 : p.base.y * 28 * d);
  }
  const d = s.dir(kicking);
  const pair = kicking === 'home' ? ['H9', 'H8'] : ['A9', 'A10'];
  out[pair[0]] = v(-d * 0.6, 0.5);
  out[pair[1]] = v(-d * 1.4, -2.4);
  return out;
}

// The rule-based analyst: reads the tagged clips (and the scan, when there is one) and writes findings
// that each point at the clips that prove them. No model involved; the local language model builds on this.
import { playerLabel } from './clips';
import { minuteLabel } from './time';
import { MatchEvent, Project, Side } from './types';

export interface Insight {
  id: string;
  title: string;
  text: string;
  /** Clips that back the finding, in time order. */
  clips: string[];
  side: Side | null;
  /** Higher sorts first. */
  weight: number;
}

const SIDES: Side[] = ['home', 'away'];
const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

export function teamStats(p: Project) {
  const by = byTag(p);
  const count = (tag: string, side: Side) => (by[tag] ?? []).filter((e) => e.team === side).length;
  return SIDES.map((side) => ({
    side,
    goals: count('goal', side),
    shots: count('shot', side),
    corners: count('corner', side),
    freeKicks: count('free kick', side),
    fouls: count('foul', side),
    ballWon: count('ball won', side),
    ballLost: count('ball lost', side),
    presses: count('press', side),
    counters: count('counter', side),
  }));
}

function byTag(p: Project): Record<string, MatchEvent[]> {
  const out: Record<string, MatchEvent[]> = {};
  for (const e of [...p.events].sort((a, b) => a.time - b.time)) {
    const name = p.tags.find((t) => t.id === e.tagId)?.name.toLowerCase();
    if (name) (out[name] ??= []).push(e);
  }
  return out;
}

export function buildInsights(p: Project): Insight[] {
  const out: Insight[] = [];
  const by = byTag(p);
  const all = [...p.events].sort((a, b) => a.time - b.time);
  const tagName = (e: MatchEvent) => p.tags.find((t) => t.id === e.tagId)?.name ?? 'Clip';
  const team = (s: Side) => p.teams[s].name;
  const at = (e: MatchEvent) => minuteLabel(e.time, p.periods);
  const get = (tag: string, side?: Side) => (by[tag] ?? []).filter((e) => !side || e.team === side);
  const within = (from: MatchEvent, tag: string, side: Side, secs: number) => get(tag, side).find((e) => e.time > from.time && e.time - from.time <= secs);
  const who = (e: MatchEvent) => {
    const l = playerLabel(p, e);
    return l ? ` (${l})` : '';
  };
  const spanLabel = (t0: number, t1: number) => {
    const a = minuteLabel(t0, p.periods);
    const b = minuteLabel(t1, p.periods);
    return a === b ? `Around ${a}` : `Between ${a} and ${b}`;
  };
  let n = 0;
  const add = (i: Omit<Insight, 'id'>) => out.push({ ...i, id: `i${++n}` });

  // ------------------------------------------------------------ how each goal came about
  for (const g of get('goal')) {
    const before = all.filter((e) => e.team === g.team && e.id !== g.id && e.time < g.time && g.time - e.time <= 30);
    const opp = all.filter((e) => e.team === other(g.team) && e.time < g.time && g.time - e.time <= 30);
    const names = new Set(before.map((e) => tagName(e).toLowerCase()));
    const won = before.filter((e) => ['ball won', 'counter'].includes(tagName(e).toLowerCase()));
    let story: string;
    if (names.has('corner') || names.has('free kick')) {
      const sp = before.find((e) => ['corner', 'free kick'].includes(tagName(e).toLowerCase()))!;
      story = `came from a ${tagName(sp).toLowerCase()} ${Math.round(g.time - sp.time)} s earlier`;
    } else if (won.length) {
      const w = won[0];
      story = `came ${Math.round(g.time - w.time)} s after winning the ball${who(w)}${names.has('counter') ? ', on a fast break' : ''}`;
      const lost = opp.find((e) => tagName(e).toLowerCase() === 'ball lost' && Math.abs(e.time - w.time) < 3);
      if (lost) story += `. ${team(other(g.team))} gave it away${who(lost)}`;
    } else if (names.has('build-up')) {
      story = 'finished a patient build-up';
    } else {
      story = 'came with nothing tagged in the 30 seconds before it';
    }
    const press = before.find((e) => tagName(e).toLowerCase() === 'press');
    if (press && !story.includes('build-up')) story += `, after a press${who(press)}`;
    add({
      title: `${team(g.team)} goal, ${at(g)}`,
      text: `The goal${who(g)} ${story}.`,
      clips: [...before.map((e) => e.id), g.id],
      side: g.team,
      weight: 100 - out.length,
    });
  }

  // ------------------------------------------------------------ finishing
  const stats = teamStats(p);
  const shooters = stats.filter((s) => s.shots + s.goals > 0);
  if (shooters.length) {
    const parts = stats.map((s) => {
      const shots = Math.max(s.shots, s.goals);
      return `${team(s.side)} ${plural(s.goals, 'goal')} from ${plural(shots, 'shot')}`;
    });
    const best = [...stats].sort((a, b) => b.shots - a.shots)[0];
    const otherS = stats.find((s) => s.side !== best.side)!;
    let extra = '';
    if (best.shots >= 3 && best.shots >= otherS.shots * 2) extra = ` ${team(best.side)} had twice as many chances or more.`;
    if (best.shots > otherS.shots && best.goals < otherS.goals) extra = ` ${team(best.side)} created more but finished worse.`;
    add({
      title: 'Finishing',
      text: `${parts.join('; ')}.${extra}`,
      clips: [...get('shot'), ...get('goal')].sort((a, b) => a.time - b.time).map((e) => e.id),
      side: null,
      weight: 80,
    });
  }

  // ------------------------------------------------------------ winning the ball and what followed
  for (const side of SIDES) {
    const wins = get('ball won', side);
    if (wins.length < 1) continue;
    const toShot = wins.filter((w) => within(w, 'shot', side, 15) || within(w, 'goal', side, 15));
    if (!toShot.length) continue;
    add({
      title: `${team(side)} after winning the ball`,
      text: `${toShot.length} of ${team(side)}'s ${plural(wins.length, 'ball win')} led to a shot within 15 seconds (${pct(toShot.length, wins.length)}%).`,
      clips: toShot.flatMap((w) => [w.id, (within(w, 'goal', side, 15) ?? within(w, 'shot', side, 15))!.id]),
      side,
      weight: 60 + toShot.length * 4,
    });
  }

  // ------------------------------------------------------------ pressing
  for (const side of SIDES) {
    const presses = get('press', side);
    if (!presses.length) continue;
    const worked = presses.filter((pr) => within(pr, 'ball won', side, 8));
    add({
      title: `${team(side)} pressing`,
      text: worked.length
        ? `${team(side)}'s press won the ball back ${worked.length} of ${plural(presses.length, 'time')} within 8 seconds.`
        : `${team(side)} pressed ${plural(presses.length, 'time')} without winning the ball back within 8 seconds.`,
      clips: presses.flatMap((pr) => {
        const w = within(pr, 'ball won', side, 8);
        return w ? [pr.id, w.id] : [pr.id];
      }),
      side,
      weight: 50 + worked.length * 3,
    });
  }

  // ------------------------------------------------------------ fast breaks
  for (const side of SIDES) {
    const counters = get('counter', side);
    if (!counters.length) continue;
    const ended = counters.filter((c) => within(c, 'shot', side, 15) || within(c, 'goal', side, 15));
    add({
      title: `${team(side)} on the break`,
      text: `${plural(counters.length, 'fast break')}, ${ended.length ? `${ended.length} ending in a shot` : 'none ending in a shot'}.`,
      clips: counters.flatMap((c) => {
        const s = within(c, 'goal', side, 15) ?? within(c, 'shot', side, 15);
        return s ? [c.id, s.id] : [c.id];
      }),
      side,
      weight: 45 + ended.length * 5,
    });
  }

  // ------------------------------------------------------------ set pieces
  for (const side of SIDES) {
    const sp = [...get('corner', side), ...get('free kick', side)].sort((a, b) => a.time - b.time);
    if (!sp.length) continue;
    const threat = sp.filter((s) => within(s, 'shot', side, 10) || within(s, 'goal', side, 10) || get('shot', side).some((x) => Math.abs(x.time - s.time) < 1));
    add({
      title: `${team(side)} set pieces`,
      text: `${[plural(get('corner', side).length, 'corner'), plural(get('free kick', side).length, 'free kick')].filter((x) => !x.startsWith('0 ')).join(' and ')}, ${
        threat.length === 0 ? 'none producing a shot' : threat.length === sp.length && sp.length === 1 ? 'which produced a shot' : `${threat.length} producing a shot`
      }.`,
      clips: sp.map((e) => e.id),
      side,
      weight: 40 + threat.length * 5,
    });
  }

  // ------------------------------------------------------------ losing the ball
  for (const side of SIDES) {
    const lost = get('ball lost', side);
    if (!lost.length) continue;
    const punished = lost.filter((l) => within(l, 'shot', other(side), 15) || within(l, 'goal', other(side), 15));
    const culprits = new Map<string, number>();
    for (const l of lost) {
      const lbl = playerLabel(p, l);
      if (lbl) culprits.set(lbl, (culprits.get(lbl) ?? 0) + 1);
    }
    const top = [...culprits.entries()].sort((a, b) => b[1] - a[1])[0];
    add({
      title: `${team(side)} losing the ball`,
      text:
        `${team(side)} lost the ball ${plural(lost.length, 'time')}` +
        (punished.length ? `, and ${team(other(side))} shot within 15 seconds after ${punished.length} of them` : '') +
        (top && top[1] > 1 ? `. ${top[0]} lost it ${top[1]} times` : '') +
        '.',
      clips: lost.map((e) => e.id),
      side,
      weight: 40 + punished.length * 8,
    });
  }

  // ------------------------------------------------------------ discipline
  const fouls = SIDES.map((s) => get('foul', s));
  if (fouls[0].length + fouls[1].length > 0) {
    const costly = [...fouls[0], ...fouls[1]].filter((f) => within(f, 'shot', other(f.team), 15) || within(f, 'goal', other(f.team), 15));
    add({
      title: 'Fouls',
      text: `${team('home')} ${plural(fouls[0].length, 'foul')}, ${team('away')} ${plural(fouls[1].length, 'foul')}.${costly.length ? ` ${plural(costly.length, 'foul')} gave the other side a shot within 15 seconds.` : ''}`,
      clips: [...fouls[0], ...fouls[1]].sort((a, b) => a.time - b.time).map((e) => e.id),
      side: null,
      weight: 30 + costly.length * 8,
    });
  }

  // ------------------------------------------------------------ halves compared
  if (p.periods.length >= 2) {
    const [h1, h2] = [...p.periods].sort((a, b) => a.videoTime - b.videoTime);
    const inHalf = (e: MatchEvent, h: 1 | 2) => (h === 1 ? e.time >= h1.videoTime && e.time < h2.videoTime : e.time >= h2.videoTime);
    const attacking = ['shot', 'goal', 'corner', 'counter'];
    const lines: string[] = [];
    for (const side of SIDES) {
      const a1 = all.filter((e) => e.team === side && inHalf(e, 1) && attacking.includes(tagName(e).toLowerCase())).length;
      const a2 = all.filter((e) => e.team === side && inHalf(e, 2) && attacking.includes(tagName(e).toLowerCase())).length;
      if (a1 + a2 >= 2 && Math.abs(a1 - a2) >= 2)
        lines.push(`${team(side)} went from ${a1} attacking moments in the ${h1.label.toLowerCase()} to ${a2} in the ${h2.label.toLowerCase()}`);
    }
    if (lines.length) add({ title: 'Half by half', text: lines.join('; ') + '.', clips: [], side: null, weight: 35 });
  }

  // ------------------------------------------------------------ best spell
  const dur = p.video?.duration ?? (all.length ? all[all.length - 1].end : 0);
  if (dur > 0 && all.length >= 4) {
    const win = Math.max(60, Math.min(600, dur / 6));
    const attacking = ['shot', 'goal', 'corner', 'counter', 'free kick'];
    let best: { side: Side; from: number; n: number; ids: string[] } | null = null;
    for (const side of SIDES) {
      const evs = all.filter((e) => e.team === side && attacking.includes(tagName(e).toLowerCase()));
      for (const e of evs) {
        const inWin = evs.filter((x) => x.time >= e.time && x.time < e.time + win);
        const against = all.filter((x) => x.team === other(side) && x.time >= e.time && x.time < e.time + win && attacking.includes(tagName(x).toLowerCase())).length;
        const score = inWin.length - against;
        if (inWin.length >= 3 && (!best || score > best.n)) best = { side, from: e.time, n: score, ids: inWin.map((x) => x.id) };
      }
    }
    if (best && best.n >= 2) {
      const evs = all.filter((e) => best!.ids.includes(e.id));
      const counts = new Map<string, number>();
      for (const e of evs) counts.set(tagName(e).toLowerCase(), (counts.get(tagName(e).toLowerCase()) ?? 0) + 1);
      add({
        title: `${team(best.side)}'s best spell`,
        text: `${spanLabel(evs[0].time, evs[evs.length - 1].time)}: ${[...counts.entries()].map(([k, v]) => plural(v, k)).join(', ')}.`,
        clips: best.ids,
        side: best.side,
        weight: 55,
      });
    }
  }

  // ------------------------------------------------------------ players
  const involvement = new Map<string, { label: string; side: Side; ids: string[]; tags: string[] }>();
  for (const e of all) {
    if (!e.playerId) continue;
    const lbl = playerLabel(p, e);
    if (!lbl) continue;
    const cur = involvement.get(e.playerId) ?? { label: lbl, side: e.team, ids: [], tags: [] };
    cur.ids.push(e.id);
    cur.tags.push(tagName(e).toLowerCase());
    involvement.set(e.playerId, cur);
  }
  const ranked = [...involvement.values()].sort((a, b) => b.ids.length - a.ids.length);
  if (ranked.length && ranked[0].ids.length >= 2) {
    const r = ranked[0];
    const tags = [...new Set(r.tags)];
    add({
      title: `Most involved: ${r.label}`,
      text: `${r.label} (${team(r.side)}) appears in ${plural(r.ids.length, 'clip')}: ${tags.join(', ')}.`,
      clips: r.ids,
      side: r.side,
      weight: 38,
    });
  }

  // ------------------------------------------------------------ from the scan: territory and the crowd
  const a = p.analysis;
  if (a?.territory) {
    const lead: Side = a.territory.home >= a.territory.away ? 'home' : 'away';
    const share = Math.round(a.territory[lead] * 100);
    if (share >= 55)
      add({
        title: 'Territory',
        text: `Play was in ${team(other(lead))}'s half for about ${share}% of the time the camera could be read, so ${team(lead)} spent more time attacking.`,
        clips: [],
        side: lead,
        weight: 33,
      });
  }
  if (a?.excitement.length) {
    const peaks = a.excitement
      .map((v, t) => ({ v, t }))
      .filter((x, i, arr) => x.v > 6 && x.v >= (arr[i - 1]?.v ?? -99) && x.v >= (arr[i + 1]?.v ?? -99))
      .sort((x, y) => y.v - x.v)
      .slice(0, 3);
    if (peaks.length) {
      const near = (t: number) => all.filter((e) => Math.abs(e.time - t) < 12).sort((x, y) => Math.abs(x.time - t) - Math.abs(y.time - t))[0];
      const desc = peaks.map((pk) => {
        const e = near(pk.t);
        return `${minuteLabel(pk.t, p.periods)}${e ? ` (${team(e.team)} ${tagName(e).toLowerCase()})` : ''}`;
      });
      add({
        title: 'Loudest moments',
        text: `The crowd was loudest at ${desc.join(', ')}.`,
        clips: peaks.map((pk) => near(pk.t)?.id).filter((x): x is string => !!x),
        side: null,
        weight: 32,
      });
    }
  }

  return out.sort((x, y) => y.weight - x.weight);
}

/** A compact, factual brief of the match for the language model. Insight numbers match the list order. */
export function matchBrief(p: Project, insights: Insight[]): string {
  const stats = teamStats(p);
  const lines: string[] = [];
  lines.push(`Match: ${p.teams.home.name} (home) v ${p.teams.away.name} (away), ${p.date}.`);
  const g = stats.map((s) => s.goals);
  lines.push(`Score from tagged goals: ${p.teams.home.name} ${g[0]}, ${p.teams.away.name} ${g[1]}.`);
  lines.push('');
  lines.push('Tagged counts (home / away):');
  const keys: [keyof (typeof stats)[number], string][] = [
    ['shots', 'Shots'],
    ['corners', 'Corners'],
    ['freeKicks', 'Free kicks'],
    ['fouls', 'Fouls'],
    ['ballWon', 'Ball won'],
    ['ballLost', 'Ball lost'],
    ['presses', 'Presses'],
    ['counters', 'Fast breaks'],
  ];
  for (const [k, label] of keys) lines.push(`- ${label}: ${stats[0][k]} / ${stats[1][k]}`);
  lines.push('');
  lines.push('Findings (cite these by number, like [2]):');
  insights.forEach((i, idx) => lines.push(`[${idx + 1}] ${i.title}: ${i.text}`));
  const events = [...p.events].sort((a, b) => a.time - b.time);
  if (events.length) {
    lines.push('');
    lines.push('Clip log (minute, team, tag, player):');
    const shown =
      events.length > 60
        ? events.filter((e) => ['goal', 'shot', 'corner', 'free kick', 'foul'].includes((p.tags.find((t) => t.id === e.tagId)?.name ?? '').toLowerCase())).slice(0, 60)
        : events;
    for (const e of shown) {
      const tag = p.tags.find((t) => t.id === e.tagId)?.name ?? 'Clip';
      const pl = playerLabel(p, e);
      lines.push(`${minuteLabel(e.time, p.periods)} ${p.teams[e.team].short} ${tag}${pl ? ` ${pl}` : ''}${e.note ? ` (${e.note})` : ''}`);
    }
  }
  return lines.join('\n');
}

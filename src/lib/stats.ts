import { matchClockAt, periodAt } from './time';
import { MatchEvent, Project, Side } from './types';

export function eventsInPeriod(p: Project, periodId: 'all' | string) {
  if (periodId === 'all') return p.events;
  return p.events.filter((e) => periodAt(e.time, p.periods)?.id === periodId);
}

export function goals(p: Project, events: MatchEvent[]) {
  const goal = p.tags.find((t) => t.name.trim().toLowerCase() === 'goal');
  if (!goal) return null;
  return {
    home: events.filter((e) => e.tagId === goal.id && e.team === 'home').length,
    away: events.filter((e) => e.tagId === goal.id && e.team === 'away').length,
    tagId: goal.id,
  };
}

export function countsByTag(p: Project, events: MatchEvent[]) {
  return p.tags.map((t) => ({
    tag: t,
    home: events.filter((e) => e.tagId === t.id && e.team === 'home').length,
    away: events.filter((e) => e.tagId === t.id && e.team === 'away').length,
  }));
}

/** Minute on the match clock, or video minutes when no kick-off is marked. */
export function minuteOf(p: Project, t: number) {
  const c = matchClockAt(t, p.periods);
  return (c ?? t) / 60;
}

export function flowBuckets(p: Project, events: MatchEvent[], size = 5) {
  if (!events.length) return { buckets: [] as { from: number; home: number; away: number }[], size };
  const mins = events.map((e) => minuteOf(p, e.time));
  const lo = Math.floor(Math.min(...mins) / size) * size;
  const hi = Math.floor(Math.max(...mins) / size) * size;
  const buckets = [];
  for (let m = lo; m <= hi; m += size) {
    const inB = events.filter((e) => {
      const x = minuteOf(p, e.time);
      return x >= m && x < m + size;
    });
    buckets.push({ from: m, home: inB.filter((e) => e.team === 'home').length, away: inB.filter((e) => e.team === 'away').length });
  }
  return { buckets, size };
}

export function playerRows(p: Project, side: Side, events: MatchEvent[]) {
  const usedTags = p.tags.filter((t) => events.some((e) => e.tagId === t.id && e.team === side && e.playerId));
  const rows = p.teams[side].players
    .map((pl) => {
      const mine = events.filter((e) => e.team === side && e.playerId === pl.id);
      return { player: pl, total: mine.length, counts: usedTags.map((t) => mine.filter((e) => e.tagId === t.id).length) };
    })
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total || a.player.number - b.player.number);
  return { usedTags, rows };
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function eventsCsv(p: Project) {
  const head = ['minute', 'period', 'tag', 'team', 'number', 'player', 'tagged_at', 'clip_start', 'clip_end', 'note'];
  const rows = [...p.events]
    .sort((a, b) => a.time - b.time)
    .map((e) => {
      const tag = p.tags.find((t) => t.id === e.tagId);
      const pl = p.teams[e.team].players.find((x) => x.id === e.playerId);
      const c = matchClockAt(e.time, p.periods);
      return [
        c === null ? '' : Math.floor(c / 60) + 1,
        periodAt(e.time, p.periods)?.label ?? '',
        tag?.name ?? '',
        p.teams[e.team].name,
        pl?.number ?? '',
        pl?.name ?? '',
        e.time.toFixed(2),
        e.start.toFixed(2),
        e.end.toFixed(2),
        e.note,
      ];
    });
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}

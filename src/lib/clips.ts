import { Filters } from './store';
import { periodAt } from './time';
import { MatchEvent, Project } from './types';

export function filterEvents(p: Project, f: Filters): MatchEvent[] {
  const q = f.query.trim().toLowerCase();
  const tagName = new Map(p.tags.map((t) => [t.id, t.name.toLowerCase()]));
  const players = new Map([...p.teams.home.players, ...p.teams.away.players].map((x) => [x.id, x]));
  return p.events
    .filter((e) => {
      if (f.tags.length && !f.tags.includes(e.tagId)) return false;
      if (f.team !== 'all' && e.team !== f.team) return false;
      if (f.playerId && e.playerId !== f.playerId) return false;
      if (f.period !== 'all') {
        const per = periodAt(e.time, p.periods);
        if (per?.id !== f.period) return false;
      }
      if (q) {
        const pl = e.playerId ? players.get(e.playerId) : null;
        const hay = `${tagName.get(e.tagId) ?? ''} ${e.note} ${pl ? `${pl.number} ${pl.name}` : ''} ${p.teams[e.team].name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => a.time - b.time);
}

export function playerLabel(p: Project, e: MatchEvent) {
  if (!e.playerId) return null;
  const pl = p.teams[e.team].players.find((x) => x.id === e.playerId);
  return pl ? `${pl.number} ${pl.name}` : null;
}

export function telesInRange(p: Project, start: number, end: number) {
  return p.telestrations.filter((t) => t.drawings.length && t.time >= start && t.time < end).sort((a, b) => a.time - b.time);
}

export const TITLE_S = 2.6;
export const END_S = 2;

/** Reel length in seconds before encoding. */
export function reelPlan(p: Project, events: MatchEvent[], o: { titleCard: boolean; holdDrawings: boolean; endCard: boolean }) {
  let seconds = o.titleCard ? TITLE_S : 0;
  for (const e of events) {
    seconds += e.end - e.start;
    if (o.holdDrawings) for (const t of telesInRange(p, e.start, e.end)) seconds += t.hold;
  }
  if (o.endCard) seconds += END_S;
  return seconds;
}

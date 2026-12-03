import { Period } from './types';

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');

/** Video timecode: 1:02:03, 12:03, with optional frame suffix. */
export function timecode(sec: number, fps?: number) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const base = h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
  if (!fps) return base;
  const f = Math.floor((s - Math.floor(s)) * fps + 1e-6);
  return `${base}.${pad(f)}`;
}

export function periodAt(t: number, periods: Period[]): Period | null {
  let found: Period | null = null;
  for (const p of [...periods].sort((a, b) => a.videoTime - b.videoTime)) if (p.videoTime <= t + 1e-6) found = p;
  return found;
}

export function matchClockAt(t: number, periods: Period[]): number | null {
  const p = periodAt(t, periods);
  return p ? p.matchClock + (t - p.videoTime) : null;
}

/** "23'" style minute, or the video time when no kick-off has been marked. */
export function minuteLabel(t: number, periods: Period[]) {
  const c = matchClockAt(t, periods);
  if (c === null) return timecode(t);
  return `${Math.floor(c / 60) + 1}'`;
}

export function clockLabel(t: number, periods: Period[]) {
  const c = matchClockAt(t, periods);
  return c === null ? null : `${pad(c / 60)}:${pad(c % 60)}`;
}

/** Parse "45", "45:00", "1:02:03" into seconds. */
export function parseClock(s: string): number | null {
  const parts = s.trim().split(':').map((x) => Number(x));
  if (!parts.length || parts.some((x) => Number.isNaN(x))) return null;
  return parts.reduce((acc, x) => acc * 60 + x, 0) * (parts.length === 1 ? 60 : 1);
}

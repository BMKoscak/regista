// Running the match scan and acting on what it suggests.
import { tour } from './tour';
import { commit, exportSource, store, toast } from './store';
import { player } from './player';
import { TAG_PRESETS } from './templates';
import { Analysis, MatchEvent, Project, Side, Suggestion, TagType, uid } from './types';

const round = (n: number) => Math.round(n * 1000) / 1000;

export type ScanPhase = 'sound' | 'model' | 'picture' | 'teams' | 'thinking';
export type ScanDetail = 'standard' | 'strong';

export interface ScanState {
  phase: ScanPhase;
  fraction: number;
  startedAt: number;
  detail: ScanDetail;
  /** Where the detector runs: webgpu (graphics card), wasm (processor) or none. */
  backend?: string;
}

let gpuChecked: Promise<boolean> | null = null;
/** Whether this browser can run the strong detector on a graphics card. */
export function hasGpu(): Promise<boolean> {
  gpuChecked ??= (async () => {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    if (!gpu) return false;
    try {
      return !!(await gpu.requestAdapter());
    } catch {
      return false;
    }
  })();
  return gpuChecked;
}

export function savedDetail(): ScanDetail | null {
  try {
    const v = localStorage.getItem('regista.scanDetail');
    return v === 'standard' || v === 'strong' ? v : null;
  } catch {
    return null;
  }
}

export function saveDetail(d: ScanDetail) {
  try {
    localStorage.setItem('regista.scanDetail', d);
  } catch {
    /* private mode */
  }
}

let cancelScan: (() => void) | null = null;

/** Why this project's video cannot be scanned, or null when it can. */
export function scanBlocker(): string | null {
  const s = store.get();
  if (!s.media) return 'Open the match video first.';
  if (s.media.kind === 'youtube')
    return 'YouTube does not let a web page read the pictures or sound of its videos, so Regista cannot analyse it. Open the match as a video file instead.';
  if (!exportSource(s.media)) return 'This link does not let the browser read the video. Download the file and open it, or use a link from a server that allows reading.';
  return null;
}

/** Scan the whole video on this computer, then store the suggestions with the project. */
export async function runAnalysis(detail?: ScanDetail) {
  const s = store.get();
  const source = exportSource(s.media);
  const p0 = s.project;
  if (!source || !p0 || s.scan) return;
  const gpu = await hasGpu();
  // The strong detector needs a graphics card; on the processor alone it would take hours.
  const chosen: ScanDetail = (detail ?? savedDetail() ?? (gpu ? 'strong' : 'standard')) === 'strong' && gpu ? 'strong' : 'standard';
  const duration = p0.video?.duration || player.duration || 0;
  // Twice a second for clips and short videos, once a second for full matches.
  const step = duration > 1500 ? 1 : 0.5;
  store.set({ scan: { phase: 'sound', fraction: 0, startedAt: performance.now(), detail: chosen } });
  const [{ startScan }, { detect, toAnalysis }] = await Promise.all([import('../analysis/scan'), import('../analysis/detect')]);
  const base = new URL(import.meta.env.BASE_URL, location.href).href;
  const handle = startScan(source, { step, audio: true, video: true, tier: chosen, base }, (phase, fraction, backend) =>
    store.set({ scan: { ...store.get().scan!, phase: phase as ScanPhase, fraction, backend: backend ?? store.get().scan?.backend } }),
  );
  cancelScan = handle.cancel;
  try {
    const result = await handle.promise;
    store.set({ scan: { ...store.get().scan!, phase: 'thinking', fraction: 1 } });
    const project = store.get().project;
    if (!project || project.id !== p0.id) return;
    const d = detect(result, project);
    const next = toAnalysis(result, d, step);
    if (result.video) {
      const { followTrack } = await import('./camera');
      const v = project.video;
      next.follow = followTrack(result.video, v?.width && v?.height ? v.width / v.height : 16 / 9);
    }
    // A kick-off already on the match clock needs no button.
    for (const ps of next.periods) if (project.periods.some((x) => x.label === ps.label && Math.abs(x.videoTime - ps.time) < 10)) ps.applied = true;
    // Keep earlier decisions when scanning again.
    const prev = project.analysis;
    if (prev) {
      for (const sg of next.suggestions) {
        const old = prev.suggestions.find((o) => o.tag === sg.tag && Math.abs(o.time - sg.time) < 3 && o.status !== 'open');
        if (old && sg.status === 'open') Object.assign(sg, { status: old.status, eventId: old.eventId });
      }
      for (const ps of next.periods) if (prev.periods.some((o) => o.applied && Math.abs(o.time - ps.time) < 5)) ps.applied = true;
    }
    commit((p) => ({ ...p, analysis: next }));
    tour.mark('scan');
    const open = next.suggestions.filter((x) => x.status === 'open').length;
    const dup = next.suggestions.filter((x) => x.status === 'duplicate').length;
    toast(
      open
        ? `Found ${open} moment${open === 1 ? '' : 's'} to review${dup ? `, ${dup} already tagged` : ''}`
        : dup
          ? `Every moment found is already tagged (${dup})`
          : 'The scan found no clear moments in this video',
    );
    if (open) store.set({ view: 'analyse', clipTab: 'suggested' });
  } catch (e) {
    if ((e as Error).name !== 'AbortError') toast(`The scan stopped: ${(e as Error).message}`, 'error');
  } finally {
    cancelScan = null;
    store.set({ scan: null });
  }
}

export function stopAnalysis() {
  cancelScan?.();
}

function patchAnalysis(fn: (a: Analysis) => Analysis, p: Project): Project {
  return p.analysis ? { ...p, analysis: fn(p.analysis) } : p;
}

/** Find the project's tag for a suggestion, adding it from the match preset when missing. */
function tagFor(p: Project, name: string): { project: Project; tag: TagType } {
  const found = p.tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
  if (found) return { project: p, tag: found };
  const row = TAG_PRESETS[0].rows.find((r) => r[0] === name);
  const used = new Set(p.tags.map((t) => t.key));
  const key = row && !used.has(row[1]) ? row[1] : ([...'abdeghijmnoqrtuyz'].find((k) => !used.has(k)) ?? '');
  const tag: TagType = { id: uid('t'), name, key, color: row?.[2] ?? '#A9B7B0', pre: row?.[3] ?? 6, post: row?.[4] ?? 6 };
  return { project: { ...p, tags: [...p.tags, tag] }, tag };
}

export function acceptSuggestion(id: string, team?: Side) {
  let made: string | null = null;
  commit((p0) => {
    const sg = p0.analysis?.suggestions.find((x) => x.id === id);
    if (!sg) return p0;
    const { project: p, tag } = tagFor(p0, sg.tag);
    const dur = p.video?.duration ?? player.duration;
    const ev: MatchEvent = {
      id: uid('e'),
      tagId: tag.id,
      team: team ?? sg.team ?? 'home',
      time: round(sg.time),
      start: round(Math.max(0, sg.time - tag.pre)),
      end: round(Math.min(dur || sg.time + tag.post, sg.time + tag.post)),
      playerId: null,
      note: '',
      createdAt: Date.now(),
    };
    made = ev.id;
    return patchAnalysis((a) => ({ ...a, suggestions: a.suggestions.map((x) => (x.id === id ? { ...x, status: 'accepted', eventId: ev.id, team: ev.team } : x)) }), {
      ...p,
      events: [...p.events, ev],
    });
  });
  if (made) {
    tour.mark('accept');
    selectNextSuggestion(id);
  }
}

export function skipSuggestion(id: string) {
  commit((p) => patchAnalysis((a) => ({ ...a, suggestions: a.suggestions.map((x) => (x.id === id ? { ...x, status: 'skipped' } : x)) }), p));
  selectNextSuggestion(id);
}

export function restoreSuggestion(id: string) {
  commit((p) => patchAnalysis((a) => ({ ...a, suggestions: a.suggestions.map((x) => (x.id === id ? { ...x, status: 'open' } : x)) }), p));
}

/** Accept every open suggestion at or above a confidence, each with its detected team. */
export function acceptAbove(min: number) {
  const list = openSuggestions().filter((x) => x.confidence >= min);
  if (!list.length) return;
  commit((p0) => {
    let p = p0;
    const done = new Map<string, MatchEvent>();
    for (const sg of list) {
      const r = tagFor(p, sg.tag);
      p = r.project;
      const tag = r.tag;
      const dur = p.video?.duration ?? player.duration;
      const ev: MatchEvent = {
        id: uid('e'),
        tagId: tag.id,
        team: sg.team ?? 'home',
        time: round(sg.time),
        start: round(Math.max(0, sg.time - tag.pre)),
        end: round(Math.min(dur || sg.time + tag.post, sg.time + tag.post)),
        playerId: null,
        note: '',
        createdAt: Date.now(),
      };
      done.set(sg.id, ev);
    }
    return patchAnalysis(
      (a) => ({ ...a, suggestions: a.suggestions.map((x) => (done.has(x.id) ? { ...x, status: 'accepted', eventId: done.get(x.id)!.id, team: done.get(x.id)!.team } : x)) }),
      { ...p, events: [...p.events, ...done.values()] },
    );
  });
  toast(`Added ${list.length} clip${list.length === 1 ? '' : 's'}`);
  tour.mark('accept');
  store.set({ selectedSuggestionId: null });
}

export function openSuggestions(p = store.get().project): Suggestion[] {
  return (p?.analysis?.suggestions ?? []).filter((x) => x.status === 'open').sort((a, b) => a.time - b.time);
}

export function selectSuggestion(id: string | null, seek = true) {
  store.set({ selectedSuggestionId: id, selectedEventId: null });
  const sg = store.get().project?.analysis?.suggestions.find((x) => x.id === id);
  if (sg && seek) {
    player.stopQueue();
    // Start a little before the moment so the build-up is visible.
    player.seek(Math.max(0, sg.time - 4));
  }
}

function selectNextSuggestion(afterId: string) {
  const all = (store.get().project?.analysis?.suggestions ?? []).slice().sort((a, b) => a.time - b.time);
  const idx = all.findIndex((x) => x.id === afterId);
  const next = all.slice(idx + 1).find((x) => x.status === 'open') ?? all.find((x) => x.status === 'open');
  if (next) selectSuggestion(next.id);
  else store.set({ selectedSuggestionId: null });
}

export function moveSuggestion(dir: 1 | -1) {
  const list = openSuggestions();
  if (!list.length) return;
  const cur = store.get().selectedSuggestionId;
  const idx = list.findIndex((x) => x.id === cur);
  const next = idx < 0 ? (dir > 0 ? list[0] : list[list.length - 1]) : list[Math.max(0, Math.min(list.length - 1, idx + dir))];
  selectSuggestion(next.id);
}

export function applyPeriodSuggestion(id: string) {
  commit((p) => {
    const ps = p.analysis?.periods.find((x) => x.id === id);
    if (!ps) return p;
    const periods = p.periods.filter((x) => Math.abs(x.videoTime - ps.time) > 5 && x.label !== ps.label);
    // Without a 1st half marked, assume the video starts at kick-off when the line-up is a 2nd half.
    if (!periods.length && ps.matchClock === 2700 && ps.time > 60) periods.push({ id: uid('per'), label: '1st half', videoTime: 0, matchClock: 0 });
    periods.push({ id: uid('per'), label: ps.label, videoTime: round(ps.time), matchClock: ps.matchClock });
    periods.sort((a, b) => a.videoTime - b.videoTime);
    return patchAnalysis((a) => ({ ...a, periods: a.periods.map((x) => (x.id === id ? { ...x, applied: true } : x)) }), { ...p, periods });
  });
}

/** The scan guessed which shirt colour is which team the wrong way round. */
export function swapTeams() {
  const flip = (s: Side): Side => (s === 'home' ? 'away' : 'home');
  commit((p) =>
    patchAnalysis(
      (a) => ({
        ...a,
        teamColors: a.teamColors.map((c) => ({ ...c, side: flip(c.side) })),
        teamModel: a.teamModel ? { ...a.teamModel, sides: [flip(a.teamModel.sides[0]), flip(a.teamModel.sides[1])] } : null,
        territory: a.territory ? { home: a.territory.away, away: a.territory.home } : null,
        suggestions: a.suggestions.map((x) => (x.status === 'open' && x.team ? { ...x, team: flip(x.team) } : x)),
      }),
      p,
    ),
  );
}

export function clearAnalysis() {
  commit((p) => {
    const { analysis: _a, ...rest } = p;
    return rest as Project;
  });
  store.set({ selectedSuggestionId: null, clipTab: 'clips' });
}

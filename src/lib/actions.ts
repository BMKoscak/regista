// Everything that changes the project goes through here.
import { tour } from './tour';
import { commit, eventById, loadProject, Media, store, toast } from './store';
import { player } from './player';
import { findProjectForVideo, getHandle, getProject, listProjects, saveHandle } from './persist';
import { directLink, isVideoFile, linkName, probe, probeLink } from './media';
import { youtubeId, youtubeLink, youtubeStart } from './youtube';
import { newProject, presetTags } from './templates';
import { minuteLabel, timecode } from './time';
import { Drawing, MatchEvent, Period, Project, Side, Telestration, uid } from './types';

const round = (n: number) => Math.round(n * 1000) / 1000;

// ------------------------------------------------------------------ opening videos and projects

export async function openVideo(file: File, handle?: FileSystemFileHandle) {
  if (store.get().project && store.get().media) player.time = 0;
  if (!isVideoFile(file)) {
    toast(`${file.name} is not a video file. Open an MP4, MOV, WebM or MKV.`, 'error');
    return;
  }
  const url = URL.createObjectURL(file);
  let info;
  try {
    info = await probe(file, url);
  } catch (e) {
    toast(e instanceof Error ? e.message : 'This browser cannot open that video file.', 'error');
    return;
  }
  const media: Media = { kind: 'file', url, blob: file, name: file.name };
  const cur = store.get().project;
  // A project waiting for its video (opened from a file or the recent list).
  if (cur && !store.get().media && cur.video && cur.video.name === file.name) {
    loadProject({ ...cur, video: { ...cur.video, ...info, size: file.size } }, media);
    if (handle) saveHandle(cur.id, handle).catch(() => undefined);
    return;
  }
  const existing = await findProjectForVideo(file.name, file.size);
  if (existing) {
    loadProject(existing, media);
    if (handle) saveHandle(existing.id, handle).catch(() => undefined);
    toast(`Reopened your tags for ${file.name}`);
    return;
  }
  const p = newProject(file.name.replace(/\.[^.]+$/, ''));
  p.video = { name: file.name, size: file.size, ...info, source: 'file' };
  loadProject(p, media);
  if (handle) saveHandle(p.id, handle).catch(() => undefined);
}

export async function openRecent(id: string) {
  const p = await getProject(id);
  if (!p) return;
  player.time = 0;
  // Link projects reopen straight from the link.
  if (p.video?.source === 'youtube' && p.video.youtubeId) {
    loadProject(p, { kind: 'youtube', id: p.video.youtubeId, name: p.video.name });
    return;
  }
  if (p.video?.source === 'url' && p.video.url) {
    loadProject(p, { kind: 'url', url: p.video.url, name: p.video.name, readable: !!p.video.readable });
    return;
  }
  // Try the stored file handle first (Chrome, Edge).
  try {
    const h = await getHandle(id);
    if (h && (await h.queryPermission({ mode: 'read' })) !== 'granted') await h.requestPermission({ mode: 'read' });
    if (h) {
      const file = await h.getFile();
      const url = URL.createObjectURL(file);
      loadProject(p, { kind: 'file', url, blob: file, name: file.name });
      return;
    }
  } catch {
    /* fall through to asking for the file */
  }
  loadProject(p, null);
}

/**
 * Open the generated demo match. `untagged` leaves out the clips so the match scan can find them.
 * `wide` opens the same match filmed from one fixed camera on the stand, with its scan already done,
 * so the AI camera works straight away.
 */
export async function openDemo(untagged = false, wide = false) {
  player.time = 0;
  const base = import.meta.env.BASE_URL;
  const file = wide ? 'demo-wide' : 'demo-match';
  const [meta, blob] = await Promise.all([
    fetch(`${base}demo/${file}.json`).then((r) => r.json()),
    fetch(`${base}demo/${file}.mp4`).then((r) => {
      if (!r.ok) throw new Error('Demo video missing');
      return r.blob();
    }),
  ]);
  const url = URL.createObjectURL(blob);
  const p = newProject(wide ? 'Riverside v Northgate (wide camera)' : 'Riverside v Northgate');
  p.date = '2026-11-28';
  p.video = { name: `${file}.mp4`, size: blob.size, duration: meta.duration, fps: meta.fps, width: meta.width, height: meta.height, demo: true, source: 'file' };
  const ids: Record<string, string> = {};
  for (const side of ['home', 'away'] as Side[]) {
    const t = meta.teams[side];
    p.teams[side] = {
      name: t.name,
      short: t.short,
      color: t.color,
      players: t.players.map((pl: { number: number; name: string; id: string }) => {
        const id = uid('pl');
        ids[pl.id] = id;
        return { id, number: pl.number, name: pl.name };
      }),
    };
  }
  p.periods = meta.periods.map((x: Omit<Period, 'id'>) => ({ ...x, id: uid('per') }));
  const byName = new Map(p.tags.map((t) => [t.name, t]));
  p.events = meta.events
    .map((e: { t: number; tag: string; team: Side; player: string }, i: number) => {
      const tag = byName.get(e.tag);
      if (!tag) return null;
      return {
        id: uid('e'),
        tagId: tag.id,
        team: e.team,
        time: e.t,
        start: round(Math.max(0, e.t - tag.pre)),
        end: round(Math.min(meta.duration, e.t + tag.post)),
        playerId: ids[e.player] ?? null,
        note: '',
        createdAt: Date.now() + i,
      } satisfies MatchEvent;
    })
    .filter(Boolean) as MatchEvent[];
  p.telestrations = meta.telestrations;
  if (meta.analysis) p.analysis = meta.analysis;
  if (untagged) {
    p.title = 'Riverside v Northgate (untagged)';
    p.events = [];
    p.periods = [];
    p.telestrations = [];
  }
  loadProject(p, { kind: 'file', url, blob, name: `${file}.mp4` });
}

// ------------------------------------------------------------------ links

async function projectForLink(match: (p: Project) => boolean) {
  try {
    return (await listProjects()).find((p) => p.video && match(p)) ?? null;
  } catch {
    return null;
  }
}

/** Open a YouTube link or a direct video link. Returns false with a toast when the link cannot be used. */
export async function openLink(raw: string): Promise<boolean> {
  const input = raw.trim();
  if (!input) return false;
  const yt = youtubeId(input);
  player.time = 0;
  if (yt) {
    const existing = await projectForLink((p) => p.video?.youtubeId === yt);
    if (existing) {
      loadProject(existing, { kind: 'youtube', id: yt, name: existing.video!.name });
      toast('Reopened your tags for this YouTube video');
      return true;
    }
    const p = newProject('YouTube match');
    p.video = { name: 'YouTube video', size: 0, duration: 0, fps: 25, width: 1280, height: 720, source: 'youtube', youtubeId: yt, url: input };
    loadProject(p, { kind: 'youtube', id: yt, name: 'YouTube video' });
    const start = youtubeStart(input);
    if (start) player.time = start;
    return true;
  }
  let url: string;
  try {
    url = new URL(directLink(input)).toString();
  } catch {
    toast('That does not look like a link. Paste a full address starting with https://', 'error');
    return false;
  }
  if (location.protocol === 'https:' && url.startsWith('http:')) {
    toast('Browsers block http:// videos on secure pages. Use an https:// link.', 'error');
    return false;
  }
  let info;
  try {
    info = await probeLink(url);
  } catch (e) {
    toast(e instanceof Error ? e.message : 'That link did not open as a video.', 'error');
    return false;
  }
  const name = linkName(url);
  const existing = await projectForLink((p) => p.video?.url === url);
  if (existing) {
    loadProject({ ...existing, video: { ...existing.video!, readable: info.readable } }, { kind: 'url', url, name, readable: info.readable });
    toast(`Reopened your tags for ${name}`);
    return true;
  }
  const p = newProject(name.replace(/\.[^.]+$/, ''));
  p.video = { name, size: 0, duration: info.duration, fps: info.fps, width: info.width, height: info.height, source: 'url', url, readable: info.readable };
  loadProject(p, { kind: 'url', url, name, readable: info.readable });
  if (!info.readable) toast('This link plays, but its server does not let Regista read the file, so reels cannot be exported from it.');
  return true;
}

/** Fill in details only known once a link has loaded (YouTube duration and title). No undo step. */
export function patchVideo(patch: Partial<NonNullable<Project['video']>>, title?: string) {
  const p = store.get().project;
  if (!p?.video) return;
  const next = { ...p, title: title ?? p.title, video: { ...p.video, ...patch }, updatedAt: Date.now() };
  store.set({ project: next });
  store.notifyProject(next);
}

/** Swap a link project onto a local copy of the same video, so reels can be exported. Tags are kept. */
export async function attachLocalFile(file: File) {
  const p = store.get().project;
  if (!p || !isVideoFile(file)) return;
  const url = URL.createObjectURL(file);
  let info;
  try {
    info = await probe(file, url);
  } catch (e) {
    toast(e instanceof Error ? e.message : 'This browser cannot open that video file.', 'error');
    return;
  }
  const prevDuration = p.video?.duration ?? 0;
  if (prevDuration && Math.abs(info.duration - prevDuration) > 5) {
    toast(`${file.name} is ${timecode(info.duration)} long but the linked video is ${timecode(prevDuration)}. Clips may not line up.`, 'error');
  }
  const t = player.time;
  const next = { ...p, video: { ...p.video!, ...info, name: file.name, size: file.size, source: 'file' as const }, updatedAt: Date.now() };
  store.set({ project: next, media: { kind: 'file', url, blob: file, name: file.name } });
  store.notifyProject(next);
  player.time = t;
  toast(`Using ${file.name}. Reels can now be exported.`);
}

/** Clip list as timestamped links, for pasting into a team chat. */
export function clipLinks(events: MatchEvent[]) {
  const p = store.get().project;
  if (!p?.video) return '';
  const v = p.video;
  const lines = events.map((e) => {
    const tag = p.tags.find((t) => t.id === e.tagId)?.name ?? 'Clip';
    const pl = p.teams[e.team].players.find((x) => x.id === e.playerId);
    const who = [p.teams[e.team].name, pl ? `${pl.number} ${pl.name}` : null].filter(Boolean).join(', ');
    const link = v.youtubeId ? youtubeLink(v.youtubeId, e.start) : v.url ? `${v.url}#t=${Math.floor(e.start)},${Math.ceil(e.end)}` : timecode(e.start);
    return `${minuteLabel(e.time, p.periods)} ${tag} (${who})${e.note ? `: ${e.note}` : ''}\n${link}`;
  });
  return `${p.title}\n\n${lines.join('\n\n')}`;
}

export function closeProject() {
  player.detach();
  player.time = 0;
  const m = store.get().media;
  if (m?.kind === 'file') URL.revokeObjectURL(m.url);
  store.set({ project: null, media: null, past: [], future: [], dialog: null, drawMode: false });
}

export function exportProjectFile() {
  const p = store.get().project;
  if (!p) return;
  const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `${slug(p.title)}.regista.json`);
}

export async function importProjectFile(file: File) {
  try {
    const p = JSON.parse(await file.text()) as Project;
    if (p.format !== 'regista' || !Array.isArray(p.events)) throw new Error();
    p.id = p.id || uid('p');
    loadProject(p, null);
    toast(`Opened ${p.title}. Now open the match video ${p.video?.name ?? ''}`.trim());
  } catch {
    toast(`${file.name} is not a Regista project file.`, 'error');
  }
}

// ------------------------------------------------------------------ tagging

export function tagAt(tagId: string, team: Side, t = player.time) {
  const p = store.get().project;
  const tag = p?.tags.find((x) => x.id === tagId);
  if (!p || !tag) return;
  const dur = p.video?.duration ?? player.duration;
  const ev: MatchEvent = {
    id: uid('e'),
    tagId,
    team,
    time: round(t),
    start: round(Math.max(0, t - tag.pre)),
    end: round(Math.min(dur || t + tag.post, t + tag.post)),
    playerId: null,
    note: '',
    createdAt: Date.now(),
  };
  commit((pr) => ({ ...pr, events: [...pr.events, ev] }));
  store.set({ selectedEventId: ev.id, numberBuffer: '' });
  toast(`${tag.name} tagged for ${p.teams[team].name} at ${minuteLabel(t, p.periods)}`);
  tour.mark('tag');
}

export function updateEvent(id: string, patch: Partial<MatchEvent>, merge?: string) {
  commit((p) => ({ ...p, events: p.events.map((e) => (e.id === id ? { ...e, ...patch } : e)) }), merge);
}

export function deleteEvent(id: string) {
  const e = eventById(id);
  if (!e) return;
  commit((p) => ({ ...p, events: p.events.filter((x) => x.id !== id) }));
  store.set((s) => ({ selectedEventId: null, checked: s.checked.filter((c) => c !== id) }));
}

/** Attach a player by shirt number to the selected event. */
export function assignNumber(num: number) {
  const s = store.get();
  const ev = eventById(s.selectedEventId);
  if (!ev || !s.project) return;
  const pl = s.project.teams[ev.team].players.find((x) => x.number === num);
  if (!pl) {
    toast(`${s.project.teams[ev.team].name} has no number ${num}. Add players in Squads.`, 'error');
    return;
  }
  updateEvent(ev.id, { playerId: pl.id });
  toast(`${pl.number} ${pl.name} added to the clip`);
}

export function setEdgeToPlayhead(edge: 'start' | 'end') {
  const ev = eventById(store.get().selectedEventId);
  if (!ev) return;
  const t = round(player.time);
  if (edge === 'start') updateEvent(ev.id, { start: Math.min(t, ev.end - 0.2) });
  else updateEvent(ev.id, { end: Math.max(t, ev.start + 0.2) });
}

export function selectEvent(id: string | null, seek = true) {
  store.set({ selectedEventId: id });
  const e = eventById(id);
  if (e && seek) {
    player.stopQueue();
    player.seek(e.start);
  }
}

// ------------------------------------------------------------------ periods

export function addPeriod(label: string, matchClock: number, videoTime = player.time) {
  const per: Period = { id: uid('per'), label, videoTime: round(videoTime), matchClock };
  commit((p) => ({ ...p, periods: [...p.periods, per].sort((a, b) => a.videoTime - b.videoTime) }));
  toast(`${label} starts at ${timecode(videoTime)}`);
}

export function removePeriod(id: string) {
  commit((p) => ({ ...p, periods: p.periods.filter((x) => x.id !== id) }));
}

// ------------------------------------------------------------------ telestration

/** The telestration on the current frame, if any. */
export function teleAtFrame(p: Project, t: number): Telestration | null {
  const half = 0.5 / (p.video?.fps ?? 25);
  return p.telestrations.find((x) => Math.abs(x.time - t) <= half + 1e-4) ?? null;
}

export function addDrawing(d: Omit<Drawing, 'id'>) {
  const p = store.get().project;
  if (!p) return;
  const id = uid('d');
  const t = round(player.time);
  const existing = teleAtFrame(p, t);
  commit((pr) => {
    if (existing) return { ...pr, telestrations: pr.telestrations.map((x) => (x.id === existing.id ? { ...x, drawings: [...x.drawings, { ...d, id }] } : x)) };
    return { ...pr, telestrations: [...pr.telestrations, { id: uid('tl'), time: t, hold: 3, drawings: [{ ...d, id }] }] };
  });
  store.set({ selectedDrawingId: id });
  tour.mark('draw');
  return id;
}

export function updateDrawing(teleId: string, id: string, patch: Partial<Drawing>, merge?: string) {
  commit(
    (p) => ({
      ...p,
      telestrations: p.telestrations.map((x) => (x.id === teleId ? { ...x, drawings: x.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d)) } : x)),
    }),
    merge,
  );
}

export function deleteDrawing(teleId: string, id: string) {
  commit((p) => ({
    ...p,
    telestrations: p.telestrations
      .map((x) => (x.id === teleId ? { ...x, drawings: x.drawings.filter((d) => d.id !== id) } : x))
      .filter((x) => x.drawings.length > 0),
  }));
  store.set({ selectedDrawingId: null });
}

export function clearTele(teleId: string) {
  commit((p) => ({ ...p, telestrations: p.telestrations.filter((x) => x.id !== teleId) }));
  store.set({ selectedDrawingId: null });
}

export function setHold(teleId: string, hold: number) {
  commit((p) => ({ ...p, telestrations: p.telestrations.map((x) => (x.id === teleId ? { ...x, hold } : x)) }), 'hold' + teleId);
}

export function setDrawMode(on: boolean) {
  if (on) player.pause();
  store.set({ drawMode: on, selectedDrawingId: null });
}

// ------------------------------------------------------------------ tags

export function applyPreset(presetId: string) {
  commit((p) => ({ ...p, tags: presetTags(presetId), events: [] }));
}

// ------------------------------------------------------------------ helpers

export function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'regista';
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

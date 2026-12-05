import { useSyncExternalStore } from 'react';
import { DrawingKind, MatchEvent, Project, Side } from './types';
import type { ScanState } from './analysis';
import type { CameraMode } from './camera';

export type View = 'analyse' | 'analyst' | 'squads' | 'sheet';
export type Dialog = null | 'export' | 'tags' | 'clock' | 'shortcuts' | 'project' | 'scan';
export type Tool = DrawingKind | 'select' | 'follow';

export interface Filters {
  tags: string[];
  team: 'all' | Side;
  playerId: string | null;
  period: 'all' | string;
  query: string;
}

export type Media =
  | { kind: 'file'; url: string; blob: Blob; name: string }
  | { kind: 'url'; url: string; name: string; readable: boolean }
  | { kind: 'youtube'; id: string; name: string };

/** Something the reel exporter can read frames from, or null for YouTube and locked-down links. */
export function exportSource(m: Media | null): Blob | string | null {
  if (!m) return null;
  if (m.kind === 'file') return m.blob;
  if (m.kind === 'url' && m.readable) return m.url;
  return null;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error';
}

export interface AppState {
  project: Project | null;
  media: Media | null;
  view: View;
  dialog: Dialog;
  selectedEventId: string | null;
  drawMode: boolean;
  tool: Tool;
  drawColor: string;
  selectedDrawingId: string | null;
  filters: Filters;
  checked: string[];
  pauseOnDrawings: boolean;
  toasts: Toast[];
  past: Project[];
  future: Project[];
  /** Digits typed after tagging, used to attach a shirt number to the last event. */
  numberBuffer: string;
  /** A match scan in progress. */
  scan: ScanState | null;
  selectedSuggestionId: string | null;
  clipTab: 'clips' | 'suggested';
  /** Mark the players the picture analysis can see on the paused frame. */
  showPlayers: boolean;
  /** A player being followed through the video, as a fraction done. */
  following: { fraction: number } | null;
  /** The Ctrl+K command menu. */
  palette: boolean;
  /** A control the walkthrough is pointing at, as a data-tour value. */
  spotlight: string | null;
  /** What the player shows: the whole picture, or the AI camera in landscape or vertical. */
  cameraMode: CameraMode;
}

export const emptyFilters: Filters = { tags: [], team: 'all', playerId: null, period: 'all', query: '' };

const initial: AppState = {
  project: null,
  media: null,
  view: 'analyse',
  dialog: null,
  selectedEventId: null,
  drawMode: false,
  tool: 'pass',
  drawColor: '#FF5C26',
  selectedDrawingId: null,
  filters: emptyFilters,
  checked: [],
  pauseOnDrawings: true,
  toasts: [],
  past: [],
  future: [],
  numberBuffer: '',
  scan: null,
  selectedSuggestionId: null,
  clipTab: 'clips',
  showPlayers: false,
  following: null,
  palette: false,
  spotlight: null,
  cameraMode: 'full',
};

type Listener = () => void;
let state = initial;
const listeners = new Set<Listener>();
const projectListeners = new Set<(p: Project) => void>();

export const store = {
  get: () => state,
  set(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
    const next = typeof patch === 'function' ? patch(state) : patch;
    state = { ...state, ...next };
    listeners.forEach((l) => l());
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Tell autosave about a project change made without an undo step. */
  notifyProject(p: Project) {
    projectListeners.forEach((l) => l(p));
  },
  onProjectChange(fn: (p: Project) => void) {
    projectListeners.add(fn);
    return () => projectListeners.delete(fn);
  },
};

export function useApp<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(state));
}

let mergeKey: string | null = null;
let mergeAt = 0;

/**
 * Apply a change to the project with undo history. Calls that share a `merge` key within
 * a second (dragging a clip edge, typing a note) collapse into one undo step.
 */
export function commit(fn: (p: Project) => Project, merge?: string) {
  const prev = state.project;
  if (!prev) return;
  const next = { ...fn(prev), updatedAt: Date.now() };
  const now = performance.now();
  const merging = merge && merge === mergeKey && now - mergeAt < 1000;
  mergeKey = merge ?? null;
  mergeAt = now;
  store.set({
    project: next,
    past: merging ? state.past : [...state.past.slice(-99), prev],
    future: [],
  });
  projectListeners.forEach((l) => l(next));
}

export function undo() {
  const { past, project, future } = state;
  if (!past.length || !project) return;
  const prev = past[past.length - 1];
  store.set({ project: prev, past: past.slice(0, -1), future: [project, ...future] });
  projectListeners.forEach((l) => l(prev));
}

export function redo() {
  const { past, project, future } = state;
  if (!future.length || !project) return;
  const next = future[0];
  store.set({ project: next, past: [...past, project], future: future.slice(1) });
  projectListeners.forEach((l) => l(next));
}

/** Replace the project without history (opening a file, loading the demo). */
export function loadProject(p: Project, media: Media | null) {
  store.set({
    project: p,
    media,
    past: [],
    future: [],
    selectedEventId: null,
    selectedDrawingId: null,
    selectedSuggestionId: null,
    clipTab: 'clips',
    drawMode: false,
    filters: emptyFilters,
    checked: [],
    view: 'analyse',
    dialog: null,
  });
  projectListeners.forEach((l) => l(p));
}

let toastId = 0;
export function toast(text: string, tone: Toast['tone'] = 'info') {
  const id = ++toastId;
  store.set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }));
  setTimeout(() => store.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === 'error' ? 6000 : 2600);
}

export function eventById(id: string | null): MatchEvent | null {
  if (!id || !state.project) return null;
  return state.project.events.find((e) => e.id === id) ?? null;
}

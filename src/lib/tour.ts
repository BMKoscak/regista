// The learn-by-doing walkthrough: a checklist that ticks itself off as the coach uses the app.
import { useSyncExternalStore } from 'react';

export type Step = 'play' | 'tag' | 'scan' | 'accept' | 'camera' | 'draw' | 'follow' | 'analyst' | 'export';

export interface StepInfo {
  id: Step;
  title: string;
  hint: string;
  /** The control the "Show me" button points at, as a data-tour value. */
  target: string;
}

export const STEPS: StepInfo[] = [
  { id: 'play', title: 'Play the match', hint: 'Press Space, or the play button under the video.', target: 'play' },
  { id: 'tag', title: 'Tag a moment', hint: 'When something happens, press a tag key, G for a goal. Hold Shift to tag the away team.', target: 'tagpad' },
  { id: 'scan', title: 'Let Regista find the moments', hint: 'Analyse match listens to the crowd and watches the players, then suggests what to tag.', target: 'scan' },
  { id: 'accept', title: 'Keep a suggestion', hint: 'In Suggested, pick a moment, check it on the video and press Enter to keep it.', target: 'suggested' },
  { id: 'camera', title: 'Switch on the AI camera', hint: 'Under the video, pick the AI camera. It pans and zooms with the play, in landscape or vertical for phones.', target: 'camera' },
  { id: 'draw', title: 'Draw on a frame', hint: 'Pause on a key moment, choose Draw on frame and sketch an arrow or a zone.', target: 'draw' },
  { id: 'follow', title: 'Follow a player', hint: 'While drawing, pick the follow tool and click at a player’s feet. Regista tracks them for you.', target: 'draw' },
  { id: 'analyst', title: 'Read the Analyst', hint: 'Open the Analyst to see momentum, findings and a written match report.', target: 'tab-analyst' },
  { id: 'export', title: 'Export a highlight reel', hint: 'Tick a few clips, or keep them all, and export them as one video.', target: 'export' },
];

interface TourState {
  open: boolean;
  collapsed: boolean;
  done: Step[];
}

const KEY = 'regista.tour';

function load(): TourState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (raw && Array.isArray(raw.done)) return { open: !!raw.open, collapsed: !!raw.collapsed, done: raw.done.filter((s: string) => STEPS.some((x) => x.id === s)) };
  } catch {
    /* private mode or bad data */
  }
  return { open: false, collapsed: false, done: [] };
}

let state = load();
const listeners = new Set<() => void>();

function set(patch: Partial<TourState>) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage is a bonus */
  }
  listeners.forEach((l) => l());
}

export const tour = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Record that the coach did something the walkthrough asks for. */
  mark(step: Step) {
    if (state.done.includes(step)) return;
    set({ done: [...state.done, step] });
  },
  start(fresh = false) {
    set({ open: true, collapsed: false, ...(fresh ? { done: [] } : {}) });
  },
  close: () => set({ open: false }),
  toggle: () => set({ collapsed: !state.collapsed }),
};

export function useTour() {
  return useSyncExternalStore(tour.subscribe, tour.get);
}

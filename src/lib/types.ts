export type Side = 'home' | 'away';

export interface Player {
  id: string;
  number: number;
  name: string;
}

export interface Team {
  name: string;
  short: string;
  color: string;
  players: Player[];
}

export interface TagType {
  id: string;
  name: string;
  /** Single lowercase key. Shift + key tags the away team. */
  key: string;
  color: string;
  /** Seconds of video kept before and after the moment you press the key. */
  pre: number;
  post: number;
}

export interface MatchEvent {
  id: string;
  tagId: string;
  team: Side;
  /** The moment the tag key was pressed (video seconds). */
  time: number;
  start: number;
  end: number;
  playerId: string | null;
  note: string;
  createdAt: number;
}

export type DrawingKind = 'pass' | 'run' | 'spotlight' | 'zone' | 'line' | 'pen' | 'text';

export interface Drawing {
  id: string;
  kind: DrawingKind;
  /** Points normalised to the video frame, 0..1 on both axes. */
  pts: [number, number][];
  color: string;
  /** Spotlight radius as a fraction of frame width. */
  size?: number;
  text?: string;
}

export interface Telestration {
  id: string;
  /** Frame the drawings belong to (video seconds). */
  time: number;
  /** Seconds the frame is held when presenting or exporting. */
  hold: number;
  drawings: Drawing[];
}

export interface Period {
  id: string;
  label: string;
  videoTime: number;
  /** Match clock in seconds at `videoTime`. 0 for a first-half kick-off, 2700 for the second half. */
  matchClock: number;
}

export type VideoSourceKind = 'file' | 'url' | 'youtube';

export interface VideoRef {
  name: string;
  size: number;
  duration: number;
  fps: number;
  width: number;
  height: number;
  demo?: boolean;
  /** Where the video lives. Missing means a local file (projects from before links existed). */
  source?: VideoSourceKind;
  /** Link the project was opened from (direct video URL or YouTube page). */
  url?: string;
  youtubeId?: string;
  /** Direct links only: the server allows the browser to read the file, so reels can be exported. */
  readable?: boolean;
}

export interface Project {
  format: 'regista';
  version: 1;
  id: string;
  title: string;
  date: string;
  video: VideoRef | null;
  teams: Record<Side, Team>;
  tags: TagType[];
  events: MatchEvent[];
  telestrations: Telestration[];
  periods: Period[];
  createdAt: number;
  updatedAt: number;
}

export const uid = (prefix = '') =>
  prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);

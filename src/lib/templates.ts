import { Project, Side, TagType, Team, uid } from './types';

type Row = [name: string, key: string, color: string, pre: number, post: number];

const build = (rows: Row[]): TagType[] =>
  rows.map(([name, key, color, pre, post]) => ({ id: uid('t'), name, key, color, pre, post }));

export const TAG_PRESETS: { id: string; name: string; description: string; rows: Row[] }[] = [
  {
    id: 'match',
    name: 'Match analysis',
    description: 'Phases of play, set pieces and transitions',
    rows: [
      ['Goal', 'g', '#C6F432', 14, 6],
      ['Shot', 's', '#FF8A3D', 9, 4],
      ['Save', 'v', '#2ED3B7', 6, 4],
      ['Corner', 'c', '#9B7BFF', 3, 9],
      ['Free kick', 'k', '#C48CFF', 3, 9],
      ['Foul', 'f', '#FF5C7A', 5, 4],
      ['Ball won', 'w', '#5BE38F', 5, 7],
      ['Ball lost', 'l', '#FF6B6B', 5, 7],
      ['Press', 'p', '#FFB13D', 3, 8],
      ['Counter', 'x', '#3DD6FF', 2, 11],
      ['Build-up', 'b', '#A9B7B0', 1, 13],
    ],
  },
  {
    id: 'training',
    name: 'Training session',
    description: 'Coaching points from drills and small-sided games',
    rows: [
      ['Good example', 'g', '#C6F432', 6, 4],
      ['Coaching point', 'c', '#FFB13D', 6, 4],
      ['Mistake', 'm', '#FF6B6B', 6, 4],
      ['Goal', 'o', '#3DD6FF', 8, 4],
      ['Rondo', 'r', '#9B7BFF', 4, 10],
      ['Finishing', 'f', '#FF8A3D', 5, 4],
    ],
  },
  {
    id: 'player',
    name: 'Player highlights',
    description: 'Actions for a single player reel',
    rows: [
      ['Goal', 'g', '#C6F432', 10, 4],
      ['Assist', 'a', '#3DD6FF', 8, 4],
      ['Dribble', 'd', '#FFB13D', 4, 4],
      ['Key pass', 'k', '#9B7BFF', 5, 4],
      ['Tackle', 't', '#5BE38F', 4, 4],
      ['Shot', 's', '#FF8A3D', 6, 3],
      ['Skill', 'q', '#FF5C7A', 4, 4],
    ],
  },
];

export const presetTags = (presetId: string) => build((TAG_PRESETS.find((p) => p.id === presetId) ?? TAG_PRESETS[0]).rows);

export const TEAM_COLORS = ['#4DA8FF', '#FFD23F', '#FF5C7A', '#5BE38F', '#E9EFEA', '#9B7BFF', '#FF8A3D', '#3DD6FF', '#1E2A4F', '#C0392B'];

export function blankTeam(side: Side): Team {
  return side === 'home'
    ? { name: 'Home', short: 'HOM', color: '#4DA8FF', players: [] }
    : { name: 'Away', short: 'AWY', color: '#FFD23F', players: [] };
}

export function newProject(title = 'Untitled match'): Project {
  const now = Date.now();
  return {
    format: 'regista',
    version: 1,
    id: uid('p'),
    title,
    date: new Date().toISOString().slice(0, 10),
    video: null,
    teams: { home: blankTeam('home'), away: blankTeam('away') },
    tags: presetTags('match'),
    events: [],
    telestrations: [],
    periods: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** Keys Regista keeps for playback and editing; tags cannot use them. */
export const RESERVED_KEYS = new Set([' ', '[', ']', ',', '.', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '?']);

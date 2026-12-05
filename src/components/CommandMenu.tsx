import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { closeProject, exportProjectFile, selectEvent, setDrawMode } from '../lib/actions';
import { playerLabel } from '../lib/clips';
import { player } from '../lib/player';
import { redo, store, undo, useApp, View } from '../lib/store';
import { minuteLabel } from '../lib/time';
import { tour } from '../lib/tour';
import { stopAnalysis } from '../lib/analysis';
import { desktop } from '../lib/llm';
import * as I from './Icons';

interface Cmd {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keys?: string[];
  icon?: (p: React.SVGProps<SVGSVGElement>) => JSX.Element;
  dot?: string;
  run: () => void;
}

export const openPalette = () => store.set({ palette: true });

/** Rank how well `q` matches `text`: a prefix beats a word start beats anywhere beats letters in order. */
function score(text: string, q: string) {
  const t = text.toLowerCase();
  if (!q) return 1;
  const i = t.indexOf(q);
  if (i === 0) return 100 - t.length / 100;
  if (i > 0 && /\W/.test(t[i - 1])) return 80 - i / 100;
  if (i > 0) return 60 - i / 100;
  let k = 0;
  for (const ch of t) if (ch === q[k]) k++;
  return k === q.length ? 20 : 0;
}

const go = (view: View) => () => store.set({ view });

export function CommandMenu() {
  const open = useApp((s) => s.palette);
  if (!open) return null;
  return <Palette />;
}

function Palette() {
  const project = useApp((s) => s.project!);
  const hasMedia = useApp((s) => !!s.media);
  const scanning = useApp((s) => !!s.scan);
  const drawMode = useApp((s) => s.drawMode);
  const showPlayers = useApp((s) => s.showPlayers);
  const canUndo = useApp((s) => s.past.length > 0);
  const canRedo = useApp((s) => s.future.length > 0);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const close = () => store.set({ palette: false });

  const commands = useMemo(() => {
    const c: Cmd[] = [];
    const add = (cmd: Cmd, when = true) => when && c.push(cmd);
    add({ id: 'play', group: 'Video', label: player.playing ? 'Pause' : 'Play', keys: ['Space'], icon: player.playing ? I.Pause : I.Play, run: () => player.toggle() }, hasMedia);
    add({ id: 'draw', group: 'Video', label: drawMode ? 'Stop drawing' : 'Draw on frame', icon: I.Pen, run: () => (store.set({ view: 'analyse' }), setDrawMode(!drawMode)) }, hasMedia);
    add({ id: 'players', group: 'Video', label: showPlayers ? 'Hide players' : 'Show players', hint: 'Mark the players Regista can see', icon: I.Players, run: () => store.set({ showPlayers: !showPlayers }) }, hasMedia);
    add({ id: 'cam-follow', group: 'Video', label: 'AI camera', hint: 'Pan and zoom with the play', icon: I.AiCamera, run: () => (store.set({ view: 'analyse', cameraMode: 'follow' }), !project.analysis?.follow && store.set({ dialog: 'scan' })) }, hasMedia);
    add({ id: 'cam-vertical', group: 'Video', label: 'AI camera, vertical', hint: 'Preview a 9:16 reel for phones', icon: I.Phone, run: () => (store.set({ view: 'analyse', cameraMode: 'vertical' }), !project.analysis?.follow && store.set({ dialog: 'scan' })) }, hasMedia);
    add({ id: 'cam-full', group: 'Video', label: 'Full picture', icon: I.Frame, run: () => store.set({ cameraMode: 'full' }) }, hasMedia);
    add({ id: 'clock', group: 'Video', label: 'Set kick-off times', hint: 'Match clock', icon: I.Clock, run: () => store.set({ dialog: 'clock' }) });
    add(
      scanning
        ? { id: 'scan', group: 'Match', label: 'Stop analysing', icon: I.Stop, run: stopAnalysis }
        : { id: 'scan', group: 'Match', label: project.analysis ? 'Analyse the match again' : 'Analyse match', hint: 'Find goals, shots and kick-offs', icon: I.Scan, run: () => store.set({ dialog: 'scan' }) },
      hasMedia,
    );
    add({ id: 'export', group: 'Match', label: 'Export highlight reel', icon: I.Film, run: () => store.set({ dialog: 'export' }) }, hasMedia);
    add({ id: 'save', group: 'Match', label: 'Save project file', keys: ['Ctrl', 'S'], icon: I.Download, run: exportProjectFile });
    add({ id: 'tags', group: 'Match', label: 'Edit tags', hint: 'Names, keys, colours and clip length', icon: I.Pen, run: () => store.set({ dialog: 'tags' }) });
    add({ id: 'details', group: 'Match', label: 'Match details', hint: 'Title and teams', icon: I.Sheet, run: () => store.set({ dialog: 'project' }) });
    add({ id: 'undo', group: 'Match', label: 'Undo', keys: ['Ctrl', 'Z'], icon: I.Undo, run: undo }, canUndo);
    add({ id: 'redo', group: 'Match', label: 'Redo', keys: ['Ctrl', 'Shift', 'Z'], icon: I.Redo, run: redo }, canRedo);
    add({ id: 'v-analyse', group: 'Go to', label: 'Analyse', hint: 'Video, clips and tagging', icon: I.Play, run: go('analyse') });
    add({ id: 'v-analyst', group: 'Go to', label: 'Analyst', hint: 'Momentum, findings and match report', icon: I.Spark, run: go('analyst') });
    add({ id: 'v-squads', group: 'Go to', label: 'Squads', icon: I.Shirt, run: go('squads') });
    add({ id: 'v-sheet', group: 'Go to', label: 'Match sheet', icon: I.Sheet, run: go('sheet') });
    add({ id: 'v-start', group: 'Go to', label: 'Start screen', hint: 'Open another match', icon: I.Folder, run: closeProject });
    add({ id: 'tour', group: 'Help', label: 'Walkthrough', hint: 'Learn Regista by doing', icon: I.Cone, run: () => tour.start() });
    add({ id: 'keys', group: 'Help', label: 'Keyboard shortcuts', keys: ['?'], icon: I.Keyboard, run: () => store.set({ dialog: 'shortcuts' }) });
    add({ id: 'logs', group: 'Help', label: 'Open the log folder', icon: I.Log, run: () => desktop?.openLogs?.() }, !!desktop?.openLogs);
    return c;
  }, [project, hasMedia, scanning, drawMode, showPlayers, canUndo, canRedo]);

  const query = q.trim().toLowerCase();
  const results = useMemo(() => {
    const ranked = commands
      .map((c) => ({ c, s: Math.max(score(c.label, query), score(c.hint ?? '', query) * 0.5) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => (query ? b.s - a.s : 0))
      .map((x) => x.c);
    if (query.length < 2) return ranked;
    // Clips match on tag, team, player and note, so "goal 9" finds the right one.
    const words = query.split(/\s+/);
    const clips: Cmd[] = [];
    for (const e of project.events) {
      const tag = project.tags.find((t) => t.id === e.tagId);
      const team = project.teams[e.team];
      const who = playerLabel(project, e) ?? '';
      const hay = `${tag?.name} ${team.name} ${team.short} ${who} ${e.note}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
      clips.push({
        id: e.id,
        group: 'Clips',
        label: `${tag?.name ?? 'Clip'}, ${team.name}`,
        hint: [minuteLabel(e.time, project.periods), who].filter(Boolean).join(', '),
        dot: tag?.color,
        run: () => {
          store.set({ view: 'analyse', clipTab: 'clips' });
          selectEvent(e.id);
        },
      });
      if (clips.length >= 8) break;
    }
    return [...clips, ...ranked];
  }, [commands, query, project]);

  useEffect(() => setActive(0), [query]);
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (c: Cmd | undefined) => {
    if (!c) return;
    close();
    // Let the menu close first so focus and keyboard shortcuts land back on the page.
    requestAnimationFrame(c.run);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = results.length;
      if (n) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(results[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  let lastGroup = '';
  return (
    <div className="palette-scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Command menu" onKeyDown={onKey}>
        <label className="palette-input">
          <I.Search />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search clips and commands"
            aria-label="Search clips and commands"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[active] ? `cmd-${results[active].id}` : undefined}
          />
          <span className="kbd">Esc</span>
        </label>
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {results.length === 0 && <p className="palette-empty">Nothing matches “{q}”.</p>}
          {results.map((c, i) => {
            const head = c.group !== lastGroup ? <div className="palette-group">{c.group}</div> : null;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {head}
                <div
                  id={`cmd-${c.id}`}
                  className="palette-item"
                  role="option"
                  aria-selected={i === active}
                  onPointerMove={() => i !== active && setActive(i)}
                  onClick={() => run(c)}
                >
                  <span className="ico">{c.dot ? <i style={{ background: c.dot }} /> : c.icon ? <c.icon /> : null}</span>
                  <span className="lbl">{c.label}</span>
                  {c.hint && <span className="hint">{c.hint}</span>}
                  {c.keys && (
                    <span className="keys">
                      {c.keys.map((k) => (
                        <span key={k} className="kbd">
                          {k}
                        </span>
                      ))}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="palette-foot">
          <span>
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> to move
          </span>
          <span>
            <span className="kbd">Enter</span> to run
          </span>
        </div>
      </div>
    </div>
  );
}

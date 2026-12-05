import { useEffect, useLayoutEffect, useRef } from 'react';
import { assignNumber, closeProject, deleteDrawing, deleteEvent, exportProjectFile, openVideo, setDrawMode, tagAt, teleAtFrame } from '../lib/actions';
import { player } from '../lib/player';
import { redo, store, undo, useApp, View } from '../lib/store';
import { Download, Film, Mark, Redo, Search, Undo } from './Icons';
import { CommandMenu, openPalette } from './CommandMenu';
import { HelpMenu, Spotlight, Walkthrough } from './Walkthrough';
import { ClipList } from './ClipList';
import { VideoStage } from './VideoStage';
import { TagPad } from './TagPad';
import { Inspector } from './Inspector';
import { Timeline } from './Timeline';
import { Dialogs } from './Dialogs';
import { SquadsView } from './SquadsView';
import { MatchSheet } from './MatchSheet';
import { handleDrop, pickVideo } from './StartScreen';
import { ScanButton } from './Suggestions';
import { ErrorBoundary } from './ErrorBoundary';
import { AnalystView } from './Analyst';
import { acceptSuggestion, moveSuggestion, skipSuggestion } from '../lib/analysis';

const RATES = [0.25, 0.5, 1, 1.5, 2, 4];

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

let numberTimer = 0;
function commitNumber() {
  const buf = store.get().numberBuffer;
  store.set({ numberBuffer: '' });
  if (buf) assignNumber(Number(buf));
}

function onKey(e: KeyboardEvent) {
  const s = store.get();
  if (!s.project) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    store.set({ palette: !s.palette });
    return;
  }
  if (s.palette) return;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
    return;
  }
  if (mod && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
    return;
  }
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    exportProjectFile();
    return;
  }
  if (isTyping(e.target) || s.dialog || mod || e.altKey) return;
  if (s.view !== 'analyse') return;

  if (s.drawMode) {
    if (e.key === 'Escape') {
      setDrawMode(false);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && s.selectedDrawingId) {
      const tl = teleAtFrame(s.project, player.time);
      if (tl) deleteDrawing(tl.id, s.selectedDrawingId);
      e.preventDefault();
    }
    return;
  }

  // Reviewing suggestions: arrows move, Enter adds, Delete skips.
  if (s.clipTab === 'suggested') {
    const sg = s.project.analysis?.suggestions.find((x) => x.id === s.selectedSuggestionId && x.status === 'open');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveSuggestion(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (sg && e.key === 'Enter') {
      e.preventDefault();
      const side = sg.team ?? 'home';
      acceptSuggestion(sg.id, e.shiftKey ? (side === 'home' ? 'away' : 'home') : side);
      return;
    }
    if (sg && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      skipSuggestion(sg.id);
      return;
    }
  }

  switch (e.key) {
    case ' ':
      e.preventDefault();
      player.toggle();
      return;
    case 'ArrowLeft':
    case 'ArrowRight': {
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey) player.seek(player.time + dir * 5);
      else player.step(dir);
      return;
    }
    case '[':
    case ']': {
      const i = RATES.indexOf(player.rate);
      const next = RATES[Math.max(0, Math.min(RATES.length - 1, (i < 0 ? 2 : i) + (e.key === ']' ? 1 : -1)))];
      player.setRate(next);
      return;
    }
    case 'Delete':
    case 'Backspace':
      if (s.selectedEventId) {
        e.preventDefault();
        deleteEvent(s.selectedEventId);
      }
      return;
    case 'Escape':
      player.stopQueue();
      store.set({ selectedEventId: null, numberBuffer: '' });
      return;
    case 'Enter':
      if (s.numberBuffer) {
        window.clearTimeout(numberTimer);
        commitNumber();
      }
      return;
    case '?':
      store.set({ dialog: 'shortcuts' });
      return;
  }
  if (/^[0-9]$/.test(e.key) && s.selectedEventId) {
    store.set({ numberBuffer: (s.numberBuffer + e.key).slice(-2) });
    window.clearTimeout(numberTimer);
    numberTimer = window.setTimeout(commitNumber, 900);
    return;
  }
  if (e.key.length === 1) {
    const key = e.key.toLowerCase();
    const tag = s.project.tags.find((t) => t.key === key);
    if (tag) {
      e.preventDefault();
      tagAt(tag.id, e.shiftKey ? 'away' : 'home');
      const el = document.querySelector(`[data-tagkey="${tag.id}-${e.shiftKey ? 'away' : 'home'}"]`);
      el?.classList.remove('flash');
      void (el as HTMLElement | null)?.offsetWidth;
      el?.classList.add('flash');
    }
  }
}

const TABS: { id: View; label: string }[] = [
  { id: 'analyse', label: 'Analyse' },
  { id: 'analyst', label: 'Analyst' },
  { id: 'squads', label: 'Squads' },
  { id: 'sheet', label: 'Match sheet' },
];

function ViewSwitch({ view }: { view: View }) {
  const ref = useRef<HTMLElement>(null);
  // A pill slides under the selected view, like a segmented control.
  useLayoutEffect(() => {
    const nav = ref.current;
    const place = () => {
      const el = nav?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!nav || !el) return;
      nav.style.setProperty('--x', `${el.offsetLeft}px`);
      nav.style.setProperty('--w', `${el.offsetWidth}px`);
    };
    place();
    document.fonts?.ready.then(place);
    const id = requestAnimationFrame(() => nav?.classList.add('ready'));
    return () => cancelAnimationFrame(id);
  }, [view]);
  return (
    <nav className="views" role="tablist" aria-label="Views" ref={ref}>
      {TABS.map((t) => (
        <button key={t.id} role="tab" data-tour={`tab-${t.id}`} aria-selected={view === t.id} onClick={() => store.set({ view: t.id })}>
          {t.label}
        </button>
      ))}
    </nav>
  );
}

export function Workspace() {
  const view = useApp((s) => s.view);
  const title = useApp((s) => s.project!.title);
  const canUndo = useApp((s) => s.past.length > 0);
  const canRedo = useApp((s) => s.future.length > 0);
  const hasMedia = useApp((s) => !!s.media);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app" onDragOver={(e) => e.preventDefault()} onDrop={(e) => handleDrop(e)}>
      <header className="topbar">
        <button className="brand" onClick={closeProject} title="Back to the start screen" aria-label="Regista, back to the start screen">
          <Mark />
        </button>
        <button className="title-btn" onClick={() => store.set({ dialog: 'project' })} title="Edit match details">
          {title}
        </button>
        <ViewSwitch view={view} />
        <span className="spacer" />
        <button className="search-trigger" onClick={openPalette} title="Search clips and commands (Ctrl+K)">
          <Search />
          <span className="lbl">Search clips and commands</span>
          <span className="keys">
            <span className="kbd">Ctrl</span>
            <span className="kbd">K</span>
          </span>
        </button>
        <div className="group">
          <button className="icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
            <Undo />
          </button>
          <button className="icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
            <Redo />
          </button>
          <HelpMenu />
        </div>
        <div className="group">
          <ScanButton />
          <button className="icon-btn" onClick={exportProjectFile} aria-label="Save project file" title="Save tags, squads and drawings as a file (Ctrl+S)">
            <Download />
          </button>
          <button className="btn btn-primary" data-tour="export" onClick={() => store.set({ dialog: 'export' })} disabled={!hasMedia}>
            <Film /> Export reel
          </button>
        </div>
      </header>

      {view === 'analyse' && (
        <div className="workspace">
          <ClipList />
          <section className="stage-wrap" aria-label="Video">
            <VideoStage onOpenVideo={() => pickVideo(fileRef)} />
          </section>
          <aside className="panel side" aria-label="Tagging">
            <TagPad />
            <Inspector />
          </aside>
          <section className="timeline-wrap" aria-label="Timeline">
            <Timeline />
          </section>
        </div>
      )}
      {view === 'analyst' && (
        <ErrorBoundary name="Analyst">
          <AnalystView />
        </ErrorBoundary>
      )}
      {view === 'squads' && (
        <ErrorBoundary name="Squads">
          <SquadsView />
        </ErrorBoundary>
      )}
      {view === 'sheet' && (
        <ErrorBoundary name="Match sheet">
          <MatchSheet />
        </ErrorBoundary>
      )}
      <input ref={fileRef} type="file" accept="video/*,.mkv" hidden onChange={(e) => e.target.files?.[0] && openVideo(e.target.files[0])} />
      <Dialogs />
      <CommandMenu />
      <Walkthrough />
      <Spotlight />
    </div>
  );
}

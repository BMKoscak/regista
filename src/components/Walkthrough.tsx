import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePlayerState } from '../lib/player';
import { store, useApp } from '../lib/store';
import { STEPS, StepInfo, tour, useTour } from '../lib/tour';
import { desktop } from '../lib/llm';
import { REPO_URL } from './StartScreen';
import { openPalette } from './CommandMenu';
import { Check, Chevron, Close, Cone, Github, Help, Keyboard, Log, Search } from './Icons';

/** Controls that only exist in the Analyse view. */
const ANALYSE_TARGETS = new Set(['play', 'tagpad', 'suggested', 'camera', 'draw', 'tool-follow']);

function targetFor(step: StepInfo) {
  if (step.id === 'follow' && store.get().drawMode) return 'tool-follow';
  return step.target;
}

export function showMe(step: StepInfo) {
  const target = targetFor(step);
  if (ANALYSE_TARGETS.has(target) && store.get().view !== 'analyse') store.set({ view: 'analyse' });
  store.set({ spotlight: null });
  requestAnimationFrame(() => store.set({ spotlight: target }));
}

/** The checklist card. It ticks itself off as the coach plays, tags, draws and exports. */
export function Walkthrough() {
  const t = useTour();
  const { playing } = usePlayerState();
  const view = useApp((s) => s.view);
  const [focus, setFocus] = useState<string | null>(null);
  const prevDone = useRef(t.done.length);
  const [justDone, setJustDone] = useState<string | null>(null);

  useEffect(() => {
    if (playing) tour.mark('play');
  }, [playing]);
  useEffect(() => {
    if (view === 'analyst') tour.mark('analyst');
  }, [view]);
  const aiCamera = useApp((s) => s.cameraMode !== 'full' && !!s.project?.analysis?.follow);
  useEffect(() => {
    if (aiCamera) tour.mark('camera');
  }, [aiCamera]);

  // Move on to the next step whenever one is done.
  useEffect(() => {
    if (t.done.length > prevDone.current) {
      setJustDone(t.done[t.done.length - 1]);
      setFocus(null);
      const id = window.setTimeout(() => setJustDone(null), 900);
      prevDone.current = t.done.length;
      return () => window.clearTimeout(id);
    }
    prevDone.current = t.done.length;
  }, [t.done]);

  if (!t.open) return null;
  const next = STEPS.find((s) => !t.done.includes(s.id)) ?? null;
  const current = STEPS.find((s) => s.id === focus && !t.done.includes(s.id)) ?? next;
  const n = t.done.length;
  const all = n === STEPS.length;

  if (t.collapsed) {
    return (
      <button className="tour-pill" onClick={tour.toggle} aria-label={`Walkthrough, ${n} of ${STEPS.length} done. Open it`}>
        <Ring value={n / STEPS.length} />
        <span>Walkthrough</span>
        <span className="count">
          {n} of {STEPS.length}
        </span>
      </button>
    );
  }

  return (
    <aside className="tour" aria-label="Walkthrough">
      <header className="tour-head">
        <span className="tour-icon">
          <Cone />
        </span>
        <div>
          <h2>{all ? 'You know your way around' : 'Learn Regista by doing'}</h2>
          <p>{all ? 'Watch, tag, let the scan help, draw and share a reel. That is the whole loop.' : `${n} of ${STEPS.length} done. Each one ticks itself off.`}</p>
        </div>
        <button className="icon-btn" onClick={tour.toggle} aria-label="Minimise the walkthrough" title="Minimise">
          <Chevron />
        </button>
        <button className="icon-btn" onClick={tour.close} aria-label="Close the walkthrough" title="Close. Reopen it from Help.">
          <Close />
        </button>
      </header>
      <div className="tour-progress" aria-hidden="true">
        <i style={{ width: `${(n / STEPS.length) * 100}%` }} />
      </div>
      {current && (
        <div className={`tour-now ${justDone ? 'fresh' : ''}`} key={current.id}>
          <span className="tick" />
          <div>
            <h3>{current.title}</h3>
            <p>{current.hint}</p>
            <div className="tour-actions">
              <button className="btn btn-sm" onClick={() => showMe(current)}>
                Show me
              </button>
              <button className="btn btn-sm btn-ghost" onClick={() => tour.mark(current.id)} title="Tick this one off without doing it">
                Skip
              </button>
            </div>
          </div>
        </div>
      )}
      <details className="tour-all" open={all || undefined}>
        <summary>All steps</summary>
        <ol className="tour-steps">
          {STEPS.map((s) => {
            const done = t.done.includes(s.id);
            const on = !done && current?.id === s.id;
            return (
              <li key={s.id} className={`${done ? 'done' : ''} ${on ? 'open' : ''} ${justDone === s.id ? 'pop' : ''}`}>
                <button className="tour-step" onClick={() => !done && setFocus(s.id)} disabled={done} aria-current={on ? 'step' : undefined}>
                  <span className="tick">{done && <Check />}</span>
                  <span className="title">{s.title}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </details>
      {all && (
        <footer className="tour-foot">
          <button className="btn btn-sm btn-ghost" onClick={() => tour.start(true)}>
            Start again
          </button>
          <button className="btn btn-sm btn-primary" onClick={tour.close}>
            Finish
          </button>
        </footer>
      )}
    </aside>
  );
}

function Ring({ value }: { value: number }) {
  const r = 8;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 20 20" className="ring" aria-hidden="true">
      <circle cx="10" cy="10" r={r} />
      <circle cx="10" cy="10" r={r} strokeDasharray={`${c * value} ${c}`} transform="rotate(-90 10 10)" />
    </svg>
  );
}

/** A ring around the control the walkthrough points at. It never blocks clicks. */
export function Spotlight() {
  const target = useApp((s) => s.spotlight);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [radius, setRadius] = useState(12);

  useLayoutEffect(() => {
    if (!target) return setRect(null);
    let raf = 0;
    let tries = 0;
    const measure = () => {
      const el = document.querySelector(`[data-tour="${target}"]`) as HTMLElement | null;
      if (el) {
        if (tries === 0) {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          const r = getComputedStyle(el).borderTopLeftRadius;
          setRadius(r.endsWith('%') ? 999 : (parseFloat(r) || 6) + 6);
        }
        const r = el.getBoundingClientRect();
        setRect((old) => (old && old.x === r.x && old.y === r.y && old.width === r.width && old.height === r.height ? old : r));
      } else if (tries > 30) {
        store.set({ spotlight: null });
        return;
      }
      tries++;
      raf = requestAnimationFrame(measure);
    };
    measure();
    const clear = () => store.set({ spotlight: null });
    const timer = window.setTimeout(clear, 4200);
    window.addEventListener('pointerdown', clear, true);
    window.addEventListener('keydown', clear, true);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', clear, true);
      window.removeEventListener('keydown', clear, true);
    };
  }, [target]);

  if (!target || !rect) return null;
  const pad = 6;
  return (
    <div
      className="spotlight"
      aria-hidden="true"
      style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2, borderRadius: radius }}
    />
  );
}

/** The help button in the top bar: walkthrough, shortcuts, the command menu. */
export function HelpMenu() {
  const [open, setOpen] = useState(false);
  const t = useTour();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const item = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div className="menu-wrap" ref={ref}>
      <button className="icon-btn" aria-label="Help" aria-expanded={open} title="Help" onClick={() => setOpen(!open)}>
        <Help />
      </button>
      {open && (
        <div className="menu" role="menu">
          <button role="menuitem" onClick={item(() => tour.start())}>
            <Cone /> Walkthrough
            <span className="aside">{t.done.length === STEPS.length ? 'Done' : `${t.done.length} of ${STEPS.length}`}</span>
          </button>
          <button role="menuitem" onClick={item(openPalette)}>
            <Search /> Command menu
            <span className="aside">
              <span className="kbd">Ctrl</span>
              <span className="kbd">K</span>
            </span>
          </button>
          <button role="menuitem" onClick={item(() => store.set({ dialog: 'shortcuts' }))}>
            <Keyboard /> Keyboard shortcuts
            <span className="aside">
              <span className="kbd">?</span>
            </span>
          </button>
          <hr />
          <a role="menuitem" href={`${REPO_URL}/issues`} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
            <Github /> Report a problem
          </a>
          {desktop?.openLogs && (
            <button role="menuitem" onClick={item(() => desktop?.openLogs?.())}>
              <Log /> Open the log folder
            </button>
          )}
        </div>
      )}
    </div>
  );
}


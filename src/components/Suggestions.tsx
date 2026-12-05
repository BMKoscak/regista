import { useEffect, useMemo, useRef, useState } from 'react';
import {
  acceptAbove,
  acceptSuggestion,
  applyPeriodSuggestion,
  clearAnalysis,
  hasGpu,
  openSuggestions,
  restoreSuggestion,
  runAnalysis,
  saveDetail,
  savedDetail,
  ScanDetail,
  scanBlocker,
  selectSuggestion,
  skipSuggestion,
  stopAnalysis,
  swapTeams,
} from '../lib/analysis';
import { player } from '../lib/player';
import { store, useApp } from '../lib/store';
import { minuteLabel, timecode } from '../lib/time';
import { Side } from '../lib/types';
import { Check, Close, Scan, Swap } from './Icons';

const PHASES: Record<string, string> = {
  sound: 'Listening to the crowd and the referee',
  model: 'Starting the player detector',
  picture: 'Watching the picture',
  teams: 'Learning the shirt colours',
  thinking: 'Putting it together',
};

/** Overall progress: the sound pass is quick, the picture pass takes most of the time. */
function overall(phase: string, f: number) {
  if (phase === 'sound') return f * 0.15;
  if (phase === 'picture') return 0.15 + f * 0.8;
  return 0.97;
}

export function useScanProgress() {
  const scan = useApp((s) => s.scan);
  if (!scan) return null;
  const done = overall(scan.phase, scan.fraction);
  const elapsed = (performance.now() - scan.startedAt) / 1000;
  const left = done > 0.05 ? (elapsed / done) * (1 - done) : null;
  return { label: PHASES[scan.phase], done, left };
}

export function ScanButton() {
  const p = useScanProgress();
  const has = useApp((s) => !!s.project?.analysis);
  return (
    <button className={`btn btn-ai ${p ? 'scanning' : ''}`} data-tour="scan" onClick={() => store.set({ dialog: 'scan' })} title="Let Regista watch the match and suggest moments to tag">
      <Scan /> {p ? `Analysing ${Math.round(p.done * 100)}%` : has ? 'Analysis' : 'Analyse match'}
      {p && <i className="scan-bar" style={{ width: `${p.done * 100}%` }} />}
    </button>
  );
}

function DetailPicker() {
  const [gpu, setGpu] = useState<boolean | null>(null);
  const [detail, setDetail] = useState<ScanDetail>(savedDetail() ?? 'strong');
  useEffect(() => {
    hasGpu().then(setGpu);
  }, []);
  const pick = (d: ScanDetail) => {
    setDetail(d);
    saveDetail(d);
  };
  const strong = !!gpu && detail === 'strong';
  return (
    <div className="detail-pick" role="radiogroup" aria-label="How closely to look">
      <label className={!strong ? 'on' : ''}>
        <input type="radio" name="detail" checked={!strong} onChange={() => pick('standard')} />
        <span>
          <strong>Players</strong>
          <small>A small detector that runs on any computer.</small>
        </span>
      </label>
      <label className={strong ? 'on' : ''} aria-disabled={!gpu}>
        <input type="radio" name="detail" checked={strong} disabled={!gpu} onChange={() => pick('strong')} />
        <span>
          <strong>Players and the ball</strong>
          <small>
            {gpu === false
              ? 'Needs a graphics card this browser can use (WebGPU). Chrome, Edge and the desktop app have it.'
              : 'A detector twelve times bigger, run on your graphics card. Finds shots and possession too.'}
          </small>
        </span>
      </label>
    </div>
  );
}

export function ScanDialog({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project!);
  const prog = useScanProgress();
  const a = project.analysis;
  const blocker = useApp(() => scanBlocker());
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button.btn-primary')?.focus();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of a?.suggestions ?? []) if (s.status !== 'duplicate') c[s.tag] = (c[s.tag] ?? 0) + 1;
    return Object.entries(c).sort((x, y) => y[1] - x[1]);
  }, [a]);
  const open = a ? a.suggestions.filter((s) => s.status === 'open').length : 0;
  const dup = a ? a.suggestions.filter((s) => s.status === 'duplicate').length : 0;

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Analyse match" ref={ref}>
        <div className="dialog-head">
          <h2>Analyse match</h2>
          <button className="icon-btn dialog-close" onClick={onClose} aria-label="Close">
            <Close />
          </button>
        </div>
        <div className="dialog-body scan-body">
          {prog ? (
            <>
              <p>{prog.label}…</p>
              <div className="progress" role="progressbar" aria-valuenow={Math.round(prog.done * 100)} aria-valuemin={0} aria-valuemax={100}>
                <i style={{ width: `${prog.done * 100}%` }} />
              </div>
              <p className="muted small">
                {prog.left !== null ? `About ${prog.left > 90 ? `${Math.round(prog.left / 60)} min` : `${Math.max(1, Math.round(prog.left))} s`} left. ` : ''}
                You can close this and keep working; the scan carries on.
              </p>
            </>
          ) : blocker ? (
            <p>{blocker}</p>
          ) : a ? (
            <>
              <p>
                Scanned {timecode(project.video?.duration ?? 0)} of video. {open ? `${open} moment${open === 1 ? '' : 's'} waiting for review` : 'Nothing left to review'}
                {dup ? `, ${dup} already matched your own tags` : ''}.
              </p>
              {counts.length > 0 && (
                <ul className="scan-counts">
                  {counts.map(([tag, n]) => (
                    <li key={tag}>
                      <strong>{n}</strong> {tag.toLowerCase()}
                      {n === 1 ? '' : tag.endsWith('s') ? '' : 's'}
                    </li>
                  ))}
                </ul>
              )}
              <TeamColours />
              <PeriodFinds />
            </>
          ) : (
            <>
              <p>
                Regista listens to the crowd and the referee's whistle, finds the players (and the ball) with a trained detector, and follows the camera, then suggests moments to
                tag: goals, shots, fouls and free kicks, corners, fast breaks and kick-offs. You accept or skip each one.
              </p>
              <p className="muted small">It all runs on this computer. The video is never uploaded. A full match takes a few minutes with a graphics card, longer without.</p>
              <DetailPicker />
            </>
          )}
        </div>
        <div className="dialog-foot">
          {prog ? (
            <button className="btn" onClick={stopAnalysis}>
              Stop scan
            </button>
          ) : (
            <>
              {a && (
                <button className="btn btn-ghost btn-danger" onClick={() => (clearAnalysis(), onClose())}>
                  Clear results
                </button>
              )}
              <span className="spacer" />
              {a && !blocker && (
                <button className="btn" onClick={() => runAnalysis()}>
                  Scan again
                </button>
              )}
              {a && open > 0 ? (
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    store.set({ view: 'analyse', clipTab: 'suggested', dialog: null });
                    const first = openSuggestions()[0];
                    if (first) selectSuggestion(first.id);
                  }}
                >
                  Review suggestions
                </button>
              ) : !a ? (
                <button className="btn btn-primary" disabled={!!blocker} onClick={() => runAnalysis()}>
                  <Scan /> Start scan
                </button>
              ) : (
                <button className="btn btn-primary" onClick={onClose}>
                  Done
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function TeamColours() {
  const project = useApp((s) => s.project!);
  const a = project.analysis;
  if (!a?.teamColors.length) return null;
  return (
    <div className="team-colours">
      <span className="muted small">Shirt colours found</span>
      {a.teamColors.map((c) => (
        <span key={c.side} className="kit">
          <i style={{ background: c.hex }} />
          {project.teams[c.side].name}
        </span>
      ))}
      <button className="btn btn-sm btn-ghost" onClick={swapTeams} title="The scan matched the shirts to the wrong teams">
        <Swap /> Swap
      </button>
    </div>
  );
}

function PeriodFinds() {
  const project = useApp((s) => s.project!);
  const list = project.analysis?.periods ?? [];
  if (!list.length) return null;
  return (
    <div className="period-finds">
      {list.map((ps) => (
        <div key={ps.id} className="period-find">
          <span>
            Kick-off found at {timecode(ps.time)}: <strong>{ps.label}</strong>
          </span>
          {ps.applied ? (
            <span className="muted small">
              <Check /> On the match clock
            </span>
          ) : (
            <button className="btn btn-sm" onClick={() => applyPeriodSuggestion(ps.id)}>
              Set as {ps.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function SuggestionList() {
  const project = useApp((s) => s.project!);
  const selected = useApp((s) => s.selectedSuggestionId);
  const prog = useScanProgress();
  const listRef = useRef<HTMLUListElement>(null);
  const a = project.analysis;
  const list = useMemo(() => openSuggestions(project), [project]);
  const skipped = a?.suggestions.filter((s) => s.status === 'skipped') ?? [];
  const accepted = a?.suggestions.filter((s) => s.status === 'accepted').length ?? 0;
  const dup = a?.suggestions.filter((s) => s.status === 'duplicate').length ?? 0;
  const blocker = useApp(() => scanBlocker());

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  if (prog)
    return (
      <div className="sugg-empty">
        <p>{prog.label}…</p>
        <div className="progress">
          <i style={{ width: `${prog.done * 100}%` }} />
        </div>
      </div>
    );

  if (!a)
    return (
      <div className="sugg-empty">
        <p>Regista can watch and listen to the whole match and suggest what to tag. Nothing leaves this computer.</p>
        {blocker ? (
          <p className="muted small">{blocker}</p>
        ) : (
          <button className="btn btn-primary" onClick={() => runAnalysis()}>
            <Scan /> Analyse match
          </button>
        )}
      </div>
    );

  const sides: Side[] = ['home', 'away'];
  const unapplied = a.periods.filter((p) => !p.applied);
  const strong = list.filter((s) => s.confidence >= 0.6).length;

  return (
    <>
      <div className="sugg-head">
        <span>
          {list.length ? `${list.length} to review` : 'All reviewed'}
          {accepted ? `, ${accepted} added` : ''}
          {dup ? `, ${dup} already tagged` : ''}
        </span>
        {strong > 1 && (
          <button className="btn btn-sm" onClick={() => acceptAbove(0.6)} title="Add every suggestion Regista is at least 60% sure about">
            Add {strong} likely
          </button>
        )}
      </div>
      {unapplied.map((ps) => (
        <div key={ps.id} className="sugg-period">
          <span>
            {ps.label} kicks off at {timecode(ps.time)}
          </span>
          <button className="btn btn-sm" onClick={() => applyPeriodSuggestion(ps.id)}>
            Set match clock
          </button>
        </div>
      ))}
      {list.length === 0 ? (
        <p className="empty-note">Every suggestion has been added or skipped. Scan again from Analysis if you change the video.</p>
      ) : (
        <ul className="cliplist" ref={listRef} role="listbox" aria-label="Suggested moments">
          {list.map((s) => {
            const tag = project.tags.find((t) => t.name.toLowerCase() === s.tag.toLowerCase());
            const isSel = selected === s.id;
            return (
              <li
                key={s.id}
                className="clip sugg"
                role="option"
                aria-selected={isSel}
                style={{ '--tag': tag?.color ?? '#A9B7B0', '--team': s.team ? project.teams[s.team].color : 'var(--mist)' } as React.CSSProperties}
                onClick={() => selectSuggestion(s.id)}
                onDoubleClick={() => player.playQueue([{ id: s.id, start: Math.max(0, s.time - (tag?.pre ?? 6)), end: s.time + (tag?.post ?? 5) }])}
              >
                <span className="conf" title={`${Math.round(s.confidence * 100)}% sure`}>
                  <i style={{ height: `${Math.round(s.confidence * 100)}%` }} />
                </span>
                <div className="main">
                  <span className="dot ghost" />
                  <strong>{s.tag}</strong>
                  <span className="team">{s.team ? project.teams[s.team].short : 'Team?'}</span>
                </div>
                <div className="when">
                  {minuteLabel(s.time, project.periods)}
                  <small>{Math.round(s.confidence * 100)}%</small>
                </div>
                <div className="note why">{s.reason}</div>
                {isSel && (
                  <div className="sugg-actions" onClick={(e) => e.stopPropagation()}>
                    {sides.map((side) => (
                      <button
                        key={side}
                        className={`btn btn-sm ${s.team === side || (!s.team && side === 'home') ? 'btn-primary' : ''}`}
                        onClick={() => acceptSuggestion(s.id, side)}
                        title={side === (s.team ?? 'home') ? 'Add (Enter)' : 'Add for this team (Shift+Enter)'}
                      >
                        <Check /> {project.teams[side].short}
                      </button>
                    ))}
                    <button className="btn btn-sm btn-ghost" onClick={() => skipSuggestion(s.id)} title="Skip (Delete)">
                      Skip
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {skipped.length > 0 && (
        <details className="skipped">
          <summary>{skipped.length} skipped</summary>
          <ul>
            {skipped.map((s) => (
              <li key={s.id}>
                {s.tag} at {minuteLabel(s.time, project.periods)}
                <button className="btn btn-sm btn-ghost" onClick={() => restoreSuggestion(s.id)}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="sugg-keys muted small">
        <span className="kbd">↑</span> <span className="kbd">↓</span> move, <span className="kbd">Enter</span> add, <span className="kbd">Shift</span>+
        <span className="kbd">Enter</span> add for the other team, <span className="kbd">Del</span> skip
      </p>
    </>
  );
}

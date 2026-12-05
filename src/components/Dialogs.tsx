import { useEffect, useMemo, useRef, useState } from 'react';
import { addPeriod, applyPreset, attachLocalFile, clipLinks, downloadBlob, removePeriod, slug } from '../lib/actions';
import { filterEvents, playerLabel, reelPlan } from '../lib/clips';
import type { ReelResult } from '../lib/export';
import { player } from '../lib/player';
import { commit, exportSource, store, toast, useApp } from '../lib/store';
import { RESERVED_KEYS, TAG_PRESETS } from '../lib/templates';
import { parseClock, timecode } from '../lib/time';
import { uid } from '../lib/types';
import { Close, Plus, Trash } from './Icons';
import { ScanDialog } from './Suggestions';
import { tour } from '../lib/tour';
import type { Shape } from '../lib/camera';
import { hasGpu, savedDetail } from '../lib/analysis';

function Dialog({ title, children, foot, wide, onClose }: { title: string; children: React.ReactNode; foot?: React.ReactNode; wide?: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, select, button:not(.dialog-close)')?.focus();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('keydown', k);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="icon-btn dialog-close" onClick={onClose} aria-label="Close">
            <Close />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {foot && <div className="dialog-foot">{foot}</div>}
      </div>
    </div>
  );
}

export function Dialogs() {
  const d = useApp((s) => s.dialog);
  const close = () => store.set({ dialog: null });
  if (d === 'export') return <ExportDialog onClose={close} />;
  if (d === 'tags') return <TagsDialog onClose={close} />;
  if (d === 'clock') return <ClockDialog onClose={close} />;
  if (d === 'shortcuts') return <ShortcutsDialog onClose={close} />;
  if (d === 'project') return <ProjectDialog onClose={close} />;
  if (d === 'scan') return <ScanDialog onClose={close} />;
  return null;
}

// ------------------------------------------------------------------ export

function defaultTitle(): string {
  const s = store.get();
  const p = s.project!;
  const f = s.filters;
  if (f.playerId) {
    const pl = [...p.teams.home.players, ...p.teams.away.players].find((x) => x.id === f.playerId);
    if (pl) return `${pl.name}: highlights`;
  }
  if (f.tags.length && f.tags.length <= 2) return f.tags.map((id) => p.tags.find((t) => t.id === id)?.name).join(' and ');
  if (f.team !== 'all') return `${p.teams[f.team].name} highlights`;
  return 'Match highlights';
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project!);
  const media = useApp((s) => s.media);
  const filters = useApp((s) => s.filters);
  const checked = useApp((s) => s.checked);
  const filtered = useMemo(() => filterEvents(project, filters), [project, filters]);
  const base = checked.length ? filtered.filter((e) => checked.includes(e.id)) : filtered;
  const [order, setOrder] = useState<'time' | 'tag'>('time');
  const [title, setTitle] = useState(defaultTitle);
  const [height, setHeight] = useState(Math.min(1080, project.video?.height ?? 720));
  const [opts, setOpts] = useState({ titleCard: true, captions: true, holdDrawings: true, fades: true, endCard: true });
  const [shape, setShape] = useState<Shape>(() => (store.get().cameraMode === 'vertical' ? 'vertical' : 'landscape'));
  const [camera, setCamera] = useState<'full' | 'follow'>(() => (project.analysis?.follow || store.get().cameraMode !== 'full' ? 'follow' : 'full'));
  // Phone shapes nearly always want the camera to follow the play; picking one turns it on.
  const pickShape = (s: Shape) => {
    setShape(s);
    if (s !== 'landscape') setCamera('follow');
  };
  const [progress, setProgress] = useState<{ f: number; label: string } | null>(null);
  const [result, setResult] = useState<(ReelResult & { url: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const events = useMemo(() => {
    const list = [...base];
    if (order === 'tag') list.sort((a, b) => project.tags.findIndex((t) => t.id === a.tagId) - project.tags.findIndex((t) => t.id === b.tagId) || a.time - b.time);
    return list;
  }, [base, order, project.tags]);
  const seconds = reelPlan(project, events, opts);
  const srcH = project.video?.height ?? 720;
  const heights = [...new Set([360, 540, 720, 1080, srcH].filter((h) => h <= srcH))].sort((a, b) => a - b);

  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);

  const source = exportSource(media);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = async () => {
    if (!source) return;
    player.pause();
    setError(null);
    setResult(null);
    setProgress({ f: 0, label: 'Starting' });
    abort.current = new AbortController();
    try {
      const { exportReel } = await import('../lib/export');
      const gpu = camera === 'follow' ? await hasGpu() : false;
      const r = await exportReel(project, source, {
        events,
        title,
        height,
        shape,
        camera,
        tier: (savedDetail() ?? (gpu ? 'strong' : 'standard')) === 'strong' && gpu ? 'strong' : 'standard',
        base: new URL(import.meta.env.BASE_URL, location.href).href,
        ...opts,
        signal: abort.current.signal,
        onProgress: (f, label) => setProgress({ f, label }),
      });
      setResult({ ...r, url: URL.createObjectURL(r.blob) });
      setProgress(null);
      tour.mark('export');
    } catch (e) {
      setProgress(null);
      if ((e as DOMException).name === 'AbortError') return;
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const busy = !!progress;
  const name = `${slug(project.title)}-${slug(title)}`;

  return (
    <Dialog
      title="Export highlight reel"
      wide
      onClose={() => {
        abort.current?.abort();
        onClose();
      }}
      foot={
        result ? (
          <>
            <button className="btn" onClick={() => setResult(null)}>
              Change settings
            </button>
            <button className="btn btn-primary" onClick={() => downloadBlob(result.blob, `${name}.${result.ext.replace(/^\./, '')}`)}>
              Download {(result.blob.size / 1e6).toFixed(1)} MB
            </button>
          </>
        ) : busy ? (
          <button className="btn" onClick={() => abort.current?.abort()}>
            Cancel export
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Close
            </button>
            {source ? (
              <button className="btn btn-primary" disabled={!events.length} onClick={run}>
                Export {events.length} {events.length === 1 ? 'clip' : 'clips'}
              </button>
            ) : (
              <button
                className="btn btn-primary"
                disabled={!events.length}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(clipLinks(events));
                    toast(`${events.length} clip links copied`);
                  } catch {
                    downloadBlob(new Blob([clipLinks(events)], { type: 'text/plain' }), `${slug(project.title)}-clips.txt`);
                  }
                }}
              >
                Copy {events.length} clip links
              </button>
            )}
          </>
        )
      }
    >
      {!source && !result && (
        <div className="link-note">
          <p style={{ margin: 0 }}>
            {media?.kind === 'youtube'
              ? 'YouTube does not let other sites read its video frames, so Regista cannot cut a reel from a YouTube video.'
              : 'The server hosting this video does not let Regista read the file, so a reel cannot be cut from the link.'}{' '}
            You can still share the clips as timestamped links, or open your own copy of the match video to export a reel. Your tags stay as they are.
          </p>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            Open a local copy of the video
          </button>
          <input ref={fileRef} type="file" accept="video/*,.mkv" hidden onChange={(e) => e.target.files?.[0] && attachLocalFile(e.target.files[0])} />
        </div>
      )}
      {result ? (
        <div className="export-result">
          <video src={result.url} controls autoPlay muted playsInline />
          <p className="summary">
            <span>
              <b>{timecode(result.duration)}</b> long
            </span>
            <span>
              Video <b>{result.videoCodec.toUpperCase()}</b>, audio <b>{result.audioCodec ? result.audioCodec.toUpperCase() : 'none'}</b>
            </span>
          </p>
        </div>
      ) : (
        <>
          <p className="summary">
            <span>
              <b>{events.length}</b> {checked.length ? 'ticked' : 'filtered'} clip{events.length === 1 ? '' : 's'}
            </span>
            <span>
              About <b>{timecode(seconds)}</b> long
            </span>
            {source && <span>Rendered on this computer. Nothing is uploaded.</span>}
          </p>
          {events.length === 0 && <p className="muted">No clips to export. Clear the filters or tag some moments first.</p>}
          {source && (<>
          <div className="field-row">
            <label className="field">
              <span className="label">Reel title</span>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
            </label>
            <div className="field-row">
              <label className="field">
                <span className="label">Order</span>
                <select className="select" value={order} onChange={(e) => setOrder(e.target.value as 'time' | 'tag')} disabled={busy}>
                  <option value="time">Match order</option>
                  <option value="tag">Grouped by tag</option>
                </select>
              </label>
              <label className="field">
                <span className="label">Size</span>
                <select className="select" value={height} onChange={(e) => setHeight(Number(e.target.value))} disabled={busy}>
                  {heights.map((h) => (
                    <option key={h} value={h}>
                      {shape === 'landscape' ? `${h}p` : shape === 'vertical' ? `${h} × ${Math.round((h * 16) / 9)}` : `${h} × ${h}`}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <span className="label">Shape</span>
              <div className="seg shape-pick" role="group" aria-label="Shape">
                {(
                  [
                    ['landscape', 'Landscape', '16:9'],
                    ['vertical', 'Vertical', '9:16'],
                    ['square', 'Square', '1:1'],
                  ] as const
                ).map(([s, label, ratio]) => (
                  <button key={s} aria-pressed={shape === s} disabled={busy} onClick={() => pickShape(s)}>
                    {label} <small>{ratio}</small>
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <span className="label">Camera</span>
              <div className="seg shape-pick" role="group" aria-label="Camera">
                <button aria-pressed={camera === 'full'} disabled={busy} onClick={() => setCamera('full')}>
                  {shape === 'landscape' ? 'Full picture' : 'Centre'}
                </button>
                <button className="ai-opt" aria-pressed={camera === 'follow'} disabled={busy} onClick={() => setCamera('follow')}>
                  AI camera
                </button>
              </div>
            </div>
          </div>
          {camera === 'follow' && (
            <p className="field-note">
              The AI camera pans and zooms with the play. It looks closely at each clip before encoding, which adds a little time.
            </p>
          )}
          <div className="field-row">
            {(
              [
                ['titleCard', 'Title card', 'Teams, date and reel title before the first clip'],
                ['captions', 'Clip captions', 'Tag, team, player, minute and your note'],
                ['holdDrawings', 'Hold on drawings', 'Freeze the frame and animate the telestration'],
                ['fades', 'Fade between clips', 'Short fade to black at each cut'],
                ['endCard', 'Made with Regista end card', 'Two seconds that point other coaches to the tool'],
              ] as const
            ).map(([k, label, hint]) => (
              <label key={k} className="check">
                <input type="checkbox" checked={opts[k]} disabled={busy} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} />
                <span>
                  {label}
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </div>
          </>)}
          {busy && (
            <div className="field">
              <span className="label">
                {progress.label}, {Math.round(progress.f * 100)}%
              </span>
              <div className="progress" role="progressbar" aria-valuenow={Math.round(progress.f * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div style={{ width: `${progress.f * 100}%` }} />
              </div>
            </div>
          )}
          {error && <p style={{ color: 'var(--danger)', margin: 0 }}>{error}</p>}
          {!busy && events.length > 0 && (
            <details>
              <summary className="muted" style={{ cursor: 'pointer' }}>
                Clips in this reel
              </summary>
              <ol style={{ margin: '8px 0 0', paddingLeft: 20, color: 'var(--flood-2)', fontSize: 13 }}>
                {events.map((e) => (
                  <li key={e.id}>
                    {project.tags.find((t) => t.id === e.tagId)?.name}, {project.teams[e.team].short}
                    {playerLabel(project, e) ? `, ${playerLabel(project, e)}` : ''} ({timecode(e.end - e.start)})
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
    </Dialog>
  );
}

// ------------------------------------------------------------------ tags

function TagsDialog({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project!);
  const tags = project.tags;
  const set = (id: string, patch: Partial<(typeof tags)[number]>) => commit((p) => ({ ...p, tags: p.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) }), 'tag' + id + Object.keys(patch)[0]);
  const keyProblem = (id: string, key: string) => {
    if (!key) return 'Needs a key';
    if (RESERVED_KEYS.has(key)) return 'Reserved for playback';
    if (tags.some((t) => t.id !== id && t.key === key)) return 'Used by another tag';
    return null;
  };
  return (
    <Dialog title="Tags" wide onClose={onClose} foot={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <p className="muted" style={{ margin: 0 }}>
        Each tag has one key. Press it for the home team and Shift plus the key for the away team. Before and after set how much video a clip keeps around the moment you press it.
      </p>
      <table className="tagtable">
        <thead>
          <tr>
            <th>Colour</th>
            <th>Name</th>
            <th>Key</th>
            <th>Before (s)</th>
            <th>After (s)</th>
            <th>Clips</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tags.map((t) => {
            const count = project.events.filter((e) => e.tagId === t.id).length;
            const problem = keyProblem(t.id, t.key);
            return (
              <tr key={t.id}>
                <td>
                  <input type="color" value={t.color} onChange={(e) => set(t.id, { color: e.target.value.toUpperCase() })} aria-label={`${t.name} colour`} />
                </td>
                <td>
                  <input className="input" value={t.name} onChange={(e) => set(t.id, { name: e.target.value })} aria-label="Tag name" />
                </td>
                <td>
                  <input
                    className="input key"
                    value={t.key}
                    maxLength={1}
                    aria-invalid={!!problem}
                    title={problem ?? undefined}
                    style={problem ? { borderColor: 'var(--danger)' } : undefined}
                    onChange={(e) => set(t.id, { key: e.target.value.toLowerCase().slice(-1) })}
                    aria-label={`${t.name} key`}
                  />
                </td>
                <td>
                  <input className="input num" type="number" min={0} max={60} step={0.5} value={t.pre} onChange={(e) => set(t.id, { pre: Math.max(0, Number(e.target.value)) })} aria-label="Seconds before" />
                </td>
                <td>
                  <input className="input num" type="number" min={0} max={60} step={0.5} value={t.post} onChange={(e) => set(t.id, { post: Math.max(0, Number(e.target.value)) })} aria-label="Seconds after" />
                </td>
                <td className="muted">{count}</td>
                <td>
                  <button
                    className="icon-btn"
                    aria-label={`Delete ${t.name}`}
                    onClick={() => {
                      if (count && !confirm(`Delete ${t.name} and its ${count} clips?`)) return;
                      commit((p) => ({ ...p, tags: p.tags.filter((x) => x.id !== t.id), events: p.events.filter((e) => e.tagId !== t.id) }));
                    }}
                  >
                    <Trash />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="row" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          className="btn"
          onClick={() => {
            const free = 'abcdefghijklmnopqrstuvwxyz'.split('').find((k) => !tags.some((t) => t.key === k)) ?? '';
            commit((p) => ({ ...p, tags: [...p.tags, { id: uid('t'), name: 'New tag', key: free, color: '#3DD6FF', pre: 5, post: 5 }] }));
          }}
        >
          <Plus /> Add tag
        </button>
        <span style={{ flex: 1 }} />
        <label className="muted" style={{ fontSize: 13 }}>
          Start from a template{' '}
          <select
            className="select"
            value=""
            onChange={(e) => {
              const id = e.target.value;
              if (!id) return;
              if (project.events.length && !confirm('Switching templates removes all clips in this project. Continue?')) return;
              applyPreset(id);
            }}
          >
            <option value="">Choose…</option>
            {TAG_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}: {p.description}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ match clock

function ClockDialog({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project!);
  const [label, setLabel] = useState(project.periods.length === 0 ? '1st half' : project.periods.length === 1 ? '2nd half' : 'Extra time');
  const [clock, setClock] = useState(project.periods.length === 0 ? '0:00' : project.periods.length === 1 ? '45:00' : '90:00');
  const parsed = parseClock(clock);
  return (
    <Dialog title="Match clock" onClose={onClose} foot={<button className="btn" onClick={onClose}>Done</button>}>
      <p className="muted" style={{ margin: 0 }}>
        Mark where each half kicks off in the video. Clips then show the match minute, and the match sheet can split stats by half.
      </p>
      {project.periods.length > 0 && (
        <table className="tagtable">
          <thead>
            <tr>
              <th>Period</th>
              <th>Starts in the video at</th>
              <th>Match clock</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {project.periods.map((p) => (
              <tr key={p.id}>
                <td>{p.label}</td>
                <td>{timecode(p.videoTime)}</td>
                <td>
                  {Math.floor(p.matchClock / 60)}:{String(Math.floor(p.matchClock % 60)).padStart(2, '0')}
                </td>
                <td>
                  <button className="icon-btn" onClick={() => removePeriod(p.id)} aria-label={`Remove ${p.label}`}>
                    <Trash />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="field-row">
        <label className="field">
          <span className="label">Period name</span>
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Match clock at the playhead</span>
          <input className="input" value={clock} onChange={(e) => setClock(e.target.value)} placeholder="45:00" aria-invalid={parsed === null} />
        </label>
      </div>
      <button
        className="btn btn-primary"
        disabled={parsed === null || !label.trim()}
        onClick={() => {
          addPeriod(label.trim(), parsed!);
          toast(`${label} marked`);
          onClose();
        }}
      >
        Mark {label || 'period'} at {timecode(player.time)}
      </button>
    </Dialog>
  );
}

// ------------------------------------------------------------------ shortcuts

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const tags = useApp((s) => s.project!.tags);
  const K = ({ k }: { k: string }) => <span className="kbd">{k}</span>;
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose}>
      <dl className="shortcuts">
        <dt><K k="Space" /></dt><dd>Play or pause</dd>
        <dt><K k="←" /><K k="→" /></dt><dd>Previous or next frame</dd>
        <dt><K k="Shift" /><K k="←" /><K k="→" /></dt><dd>Jump 5 seconds</dd>
        <dt><K k="[" /><K k="]" /></dt><dd>Slower or faster</dd>
        <dt><K k="a–z" /></dt><dd>Tag for the home team</dd>
        <dt><K k="Shift" /><K k="a–z" /></dt><dd>Tag for the away team</dd>
        <dt><K k="0–9" /></dt><dd>After tagging, type a shirt number to add the player</dd>
        <dt><K k="Delete" /></dt><dd>Delete the selected clip or drawing</dd>
        <dt><K k="Esc" /></dt><dd>Stop the playlist, clear the selection, or leave drawing</dd>
        <dt><K k="Ctrl" /><K k="Z" /></dt><dd>Undo (add Shift to redo)</dd>
        <dt><K k="Ctrl" /><K k="S" /></dt><dd>Save the project file</dd>
      </dl>
      <h3 className="h-cond" style={{ margin: '6px 0 0', fontSize: 18 }}>Reviewing suggestions</h3>
      <dl className="shortcuts">
        <dt><K k="↑" /><K k="↓" /></dt><dd>Previous or next suggestion</dd>
        <dt><K k="Enter" /></dt><dd>Add it as a clip for the team Regista picked</dd>
        <dt><K k="Shift" /><K k="Enter" /></dt><dd>Add it for the other team</dd>
        <dt><K k="Delete" /></dt><dd>Skip it</dd>
      </dl>
      <h3 className="h-cond" style={{ margin: '6px 0 0', fontSize: 18 }}>Your tags</h3>
      <dl className="shortcuts">
        {tags.map((t) => (
          <div key={t.id} style={{ display: 'contents' }}>
            <dt><K k={t.key} /></dt>
            <dd>{t.name}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

// ------------------------------------------------------------------ project details

function ProjectDialog({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project!);
  return (
    <Dialog title="Match details" onClose={onClose} foot={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <label className="field">
        <span className="label">Title</span>
        <input className="input" value={project.title} onChange={(e) => commit((p) => ({ ...p, title: e.target.value }), 'title')} />
      </label>
      <label className="field">
        <span className="label">Match date</span>
        <input className="input" type="date" value={project.date} onChange={(e) => commit((p) => ({ ...p, date: e.target.value }), 'date')} />
      </label>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        Video: {project.video?.name ?? 'none'}
        {project.video ? `, ${project.video.width}×${project.video.height}, ${project.video.fps} fps, ${timecode(project.video.duration)}` : ''}
      </p>
    </Dialog>
  );
}

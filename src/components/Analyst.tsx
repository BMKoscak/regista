import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildInsights, Insight, matchBrief } from '../lib/insights';
import { BROWSER_MODELS, ChatMsg, connectOllama, desktop, DesktopInfo, DOWNLOAD_URL, generate, hasWebGPU, llm, reportPrompt, SYSTEM_PROMPT, useLlm } from '../lib/llm';
import { player } from '../lib/player';
import { store, toast, useApp } from '../lib/store';
import { minuteLabel } from '../lib/time';
import { MatchEvent, Project, Side } from '../lib/types';
import { Play, Scan, Send } from './Icons';

/** Switch to the editor and play these clips in order. */
function watch(ids: string[]) {
  const p = store.get().project;
  if (!p || !store.get().media) return toast('Open the match video to watch clips.', 'error');
  const evs = ids
    .map((id) => p.events.find((e) => e.id === id))
    .filter((e): e is MatchEvent => !!e)
    .sort((a, b) => a.time - b.time);
  if (!evs.length) return;
  store.set({ view: 'analyse', clipTab: 'clips' });
  const started = performance.now();
  const go = () => {
    if (player.video) player.playQueue(evs.map((e) => ({ id: e.id, start: e.start, end: e.end })));
    else if (performance.now() - started < 3000) setTimeout(go, 60);
  };
  setTimeout(go, 60);
}

export function AnalystView() {
  const project = useApp((s) => s.project!);
  const insights = useMemo(() => buildInsights(project), [project]);
  const [lit, setLit] = useState<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const cite = (n: number) => {
    setLit(n);
    listRef.current?.children[n - 1]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  return (
    <div className="page analyst">
      <div className="page-head">
        <div>
          <h1>Analyst</h1>
          <p>Findings worked out from your clips{project.analysis ? ' and the match scan' : ''}. Each one links to the clips behind it.</p>
        </div>
        {!project.analysis && (
          <button className="btn" onClick={() => store.set({ dialog: 'scan' })}>
            <Scan /> Analyse match for more
          </button>
        )}
      </div>
      <Momentum project={project} />
      <div className="analyst-grid">
        <section aria-labelledby="findings-h">
          <h2 id="findings-h">Findings</h2>
          {insights.length === 0 ? (
            <p className="sheet-empty">Nothing to say yet. Tag goals, shots, ball wins and fouls (or let the match scan suggest them), and the findings appear here.</p>
          ) : (
            <ol className="findings" ref={listRef}>
              {insights.map((i, idx) => (
                <Finding key={i.id} i={i} n={idx + 1} lit={lit === idx + 1} project={project} />
              ))}
            </ol>
          )}
        </section>
        <AiPanel project={project} insights={insights} onCite={cite} />
      </div>
    </div>
  );
}

function Finding({ i, n, lit, project }: { i: Insight; n: number; lit: boolean; project: Project }) {
  return (
    <li className={`finding ${lit ? 'lit' : ''}`} style={{ '--team': i.side ? project.teams[i.side].color : 'var(--chalk-2)' } as React.CSSProperties}>
      <span className="num">{n}</span>
      <div>
        <h3>{i.title}</h3>
        <p>{i.text}</p>
      </div>
      {i.clips.length > 0 && (
        <button className="btn btn-sm" onClick={() => watch(i.clips)} title="Play the clips behind this finding">
          <Play /> {i.clips.length === 1 ? 'Watch clip' : `Watch ${i.clips.length} clips`}
        </button>
      )}
    </li>
  );
}

// ------------------------------------------------------------------ momentum chart

const WEIGHTS: Record<string, number> = { goal: 3, shot: 2, corner: 1, 'free kick': 1, counter: 1 };

function Momentum({ project }: { project: Project }) {
  // Nothing to chart until there are clips or a scan; the chart's size watcher needs the chart on the page.
  if (!project.events.length && !project.analysis?.excitement?.length) return null;
  return <MomentumChart project={project} />;
}

function MomentumChart({ project }: { project: Project }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dur = project.video?.duration || Math.max(60, ...project.events.map((e) => e.end));
  const n = Math.max(8, Math.min(30, Math.round(dur / 180) || 12));
  const size = dur / n;
  const buckets = useMemo(() => {
    const b = Array.from({ length: n }, (_, i) => ({
      from: i * size,
      home: 0,
      away: 0,
      goals: [] as Side[],
      ids: [] as string[],
      parts: { home: new Map<string, number>(), away: new Map<string, number>() },
    }));
    for (const e of project.events) {
      const name = project.tags.find((t) => t.id === e.tagId)?.name.toLowerCase() ?? '';
      const wgt = WEIGHTS[name];
      if (!wgt) continue;
      const k = Math.min(n - 1, Math.floor(e.time / size));
      b[k][e.team] += wgt;
      b[k].ids.push(e.id);
      b[k].parts[e.team].set(name, (b[k].parts[e.team].get(name) ?? 0) + 1);
      if (name === 'goal') b[k].goals.push(e.team);
    }
    return b;
  }, [project, n, size]);
  const max = Math.max(4, ...buckets.map((b) => Math.max(b.home, b.away)));
  const H = 168;
  const CH = 26; // crowd strip under the chart
  const mid = H / 2;
  const plotH = mid - 18;
  const L = 8;
  const bw = (w - L * 2) / n;
  const ex = project.analysis?.excitement;

  // Crowd noise, averaged into the same buckets, drawn as a faint band around the axis.
  const crowd = ex?.length
    ? buckets.map((b) => {
        const s = ex.slice(Math.floor(b.from), Math.floor(b.from + size));
        return s.length ? Math.max(0, Math.max(...s)) : 0;
      })
    : null;
  const cmax = crowd ? Math.max(8, ...crowd) : 1;
  // Crowd noise per second as a small area chart under the bars, on the same time axis.
  const crowdPath = ex?.length
    ? (() => {
        const xs = (t: number) => L + (t / dur) * (w - L * 2);
        const per = Math.max(1, Math.round(ex.length / Math.max(60, w / 3)));
        let d = `M${xs(0)},${CH}`;
        for (let t = 0; t < ex.length; t += per) {
          const v = Math.max(...ex.slice(t, t + per).map((x) => Math.max(0, x)));
          d += `L${xs(t + per / 2).toFixed(1)},${(CH - (Math.min(v, cmax) / cmax) * CH).toFixed(1)}`;
        }
        return d + `L${xs(ex.length)},${CH}Z`;
      })()
    : null;

  const hb = hover !== null ? buckets[hover] : null;
  const describe = (side: Side) => {
    const parts = [...hb!.parts[side].entries()].map(([k, v]) => `${v} ${k}${v > 1 && !k.endsWith('s') ? 's' : ''}`);
    return parts.length ? parts.join(', ') : 'nothing tagged';
  };

  return (
    <section className="momentum" aria-label="Attacking momentum over the match">
      <div className="momentum-head">
        <h2>Momentum</h2>
        <div className="legend">
          {(['home', 'away'] as Side[]).map((s) => (
            <span key={s}>
              <i style={{ background: project.teams[s].color }} />
              {project.teams[s].name} {s === 'home' ? 'above' : 'below'}
            </span>
          ))}
          {crowd && (
            <span>
              <i className="crowd" />
              Crowd noise
            </span>
          )}
        </div>
      </div>
      <div className="momentum-plot" ref={wrap} onMouseLeave={() => setHover(null)}>
        <svg width={w} height={H + (crowdPath ? CH + 6 : 0)} role="img" aria-label="Shots, corners and fast breaks for each team across the match">
          <line x1={L} x2={w - L} y1={mid} y2={mid} stroke="var(--chalk-2)" />
          {buckets.map((b, i) => {
            const x = L + i * bw + 1;
            const bwi = Math.max(2, bw - 2);
            const hh = (b.home / max) * plotH;
            const ha = (b.away / max) * plotH;
            return (
              <g key={i} opacity={hover === null || hover === i ? 1 : 0.55}>
                {hh > 0 && <path d={roundTop(x, mid - 1, bwi, hh)} fill={project.teams.home.color} />}
                {ha > 0 && <path d={roundBottom(x, mid + 1, bwi, ha)} fill={project.teams.away.color} />}
                {b.goals.map((g, j) => (
                  <circle key={j} cx={x + bwi / 2} cy={g === 'home' ? mid - hh - 8 - j * 10 : mid + ha + 8 + j * 10} r={3.5} fill="none" stroke="var(--flood)" strokeWidth={2} />
                ))}
                <rect
                  x={L + i * bw}
                  y={0}
                  width={bw}
                  height={H}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                  onClick={() => b.ids.length && watch(b.ids)}
                  style={{ cursor: b.ids.length ? 'pointer' : 'default' }}
                />
              </g>
            );
          })}
          {crowdPath && (
            <g transform={`translate(0, ${H + 6})`}>
              <path d={crowdPath} fill="var(--flood)" opacity={0.16} />
              <text x={L} y={CH - 4} fill="var(--mist)" fontSize={11}>
                Crowd noise
              </text>
            </g>
          )}
          {[0, Math.floor(n / 2), n - 1].map((i) => (
            <text key={i} x={L + i * bw + (i === n - 1 ? bw : 0)} y={H - 2} fill="var(--mist)" fontSize={11} textAnchor={i === n - 1 ? 'end' : 'start'}>
              {minuteLabel(i === n - 1 ? dur : buckets[i].from, project.periods)}
            </text>
          ))}
        </svg>
        {hb && (
          <div className="tip" style={{ left: Math.min(w - 230, Math.max(0, L + hover! * bw - 40)) }}>
            <strong>
              {minuteLabel(hb.from, project.periods) === minuteLabel(hb.from + size, project.periods)
                ? minuteLabel(hb.from, project.periods)
                : `${minuteLabel(hb.from, project.periods)} to ${minuteLabel(hb.from + size, project.periods)}`}
            </strong>
            <span>
              {project.teams.home.short}: {describe('home')}
            </span>
            <span>
              {project.teams.away.short}: {describe('away')}
            </span>
            {hb.ids.length > 0 && <small>Click to watch</small>}
          </div>
        )}
      </div>
    </section>
  );
}

const R = 4;
function roundTop(x: number, base: number, w: number, h: number) {
  const r = Math.min(R, w / 2, h);
  return `M${x},${base}V${base - h + r}Q${x},${base - h} ${x + r},${base - h}H${x + w - r}Q${x + w},${base - h} ${x + w},${base - h + r}V${base}Z`;
}
function roundBottom(x: number, base: number, w: number, h: number) {
  const r = Math.min(R, w / 2, h);
  return `M${x},${base}V${base + h - r}Q${x},${base + h} ${x + r},${base + h}H${x + w - r}Q${x + w},${base + h} ${x + w},${base + h - r}V${base}Z`;
}

// ------------------------------------------------------------------ AI panel

const reports = new Map<string, string>();
const chats = new Map<string, ChatMsg[]>();

function Cited({ text, onCite, max }: { text: string; onCite: (n: number) => void; max: number }) {
  const paras = text.split(/\n{2,}|\n(?=\d+\.\s)/).filter((p) => p.trim());
  return (
    <>
      {paras.map((para, i) => (
        <p key={i}>
          {para.split(/(\[\d+(?:\s*,\s*\d+)*\])/).map((part, j) => {
            const m = part.match(/^\[(.+)\]$/);
            if (!m) return part.replace(/\*\*/g, '');
            return m[1].split(',').map((x) => {
              const k = Number(x.trim());
              return k >= 1 && k <= max ? (
                <button key={`${j}-${k}`} className="cite" onClick={() => onCite(k)} title={`Finding ${k}`}>
                  {k}
                </button>
              ) : null;
            });
          })}
        </p>
      ))}
    </>
  );
}

function AiPanel({ project, insights, onCite }: { project: Project; insights: Insight[]; onCite: (n: number) => void }) {
  const kind = useLlm((s) => s.kind);
  const status = useLlm((s) => s.status);
  const progress = useLlm((s) => s.progress);
  const message = useLlm((s) => s.message);
  const browserModel = useLlm((s) => s.browserModel);
  const ollamaUrl = useLlm((s) => s.ollamaUrl);
  const ollamaModel = useLlm((s) => s.ollamaModel);
  const ollamaModels = useLlm((s) => s.ollamaModels);
  const [report, setReport] = useState(reports.get(project.id) ?? '');
  const [chat, setChat] = useState<ChatMsg[]>(chats.get(project.id) ?? []);
  const [q, setQ] = useState('');
  const abort = useRef<AbortController | null>(null);
  const [running, setRunning] = useState<'report' | 'chat' | null>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const brief = useMemo(() => matchBrief(project, insights), [project, insights]);
  const empty = project.events.length === 0;
  const model = BROWSER_MODELS.find((m) => m.id === browserModel) ?? BROWSER_MODELS[0];

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [chat]);
  useEffect(() => () => abort.current?.abort(), []);

  const system: ChatMsg = { role: 'system', content: `${SYSTEM_PROMPT}\n\nMatch brief:\n${brief}` };

  const writeReport = async () => {
    abort.current = new AbortController();
    setRunning('report');
    setReport('');
    try {
      const out = await generate([system, { role: 'user', content: reportPrompt(project.teams.home.name, project.teams.away.name) }], setReport, abort.current.signal);
      reports.set(project.id, out);
    } catch {
      /* status carries the message */
    } finally {
      setRunning(null);
    }
  };

  const ask = async (question: string) => {
    if (!question.trim() || running) return;
    const history: ChatMsg[] = [...chat, { role: 'user', content: question.trim() }];
    setChat([...history, { role: 'assistant', content: '' }]);
    setQ('');
    abort.current = new AbortController();
    setRunning('chat');
    try {
      const out = await generate([system, ...history.slice(-8)], (t) => setChat([...history, { role: 'assistant', content: t }]), abort.current.signal);
      const done = [...history, { role: 'assistant' as const, content: out }];
      setChat(done);
      chats.set(project.id, done);
    } catch {
      setChat(history);
    } finally {
      setRunning(null);
    }
  };

  const starters = [`What decided this match?`, `How did ${project.teams.away.name} create their chances?`, `What should ${project.teams.home.name} work on in training?`];

  return (
    <section className="ai" aria-labelledby="ai-h">
      <h2 id="ai-h">Match report</h2>
      <p className="muted small">
        A language model running on your computer turns the findings into a written report and answers questions about them. Nothing is sent to a server.
      </p>
      <div className="seg engine" role="group" aria-label="Where the model runs">
        {desktop ? (
          <button aria-pressed={kind === 'desktop'} onClick={() => llm.set({ kind: 'desktop', status: 'idle', message: '' })}>
            This computer
          </button>
        ) : (
          <button aria-pressed={kind === 'browser'} onClick={() => llm.set({ kind: 'browser', status: 'idle', message: '' })}>
            In this browser
          </button>
        )}
        <button aria-pressed={kind === 'ollama'} onClick={() => llm.set({ kind: 'ollama', status: 'idle', message: '' })}>
          Ollama
        </button>
      </div>
      {kind === 'desktop' ? (
        <DesktopModels busy={!!running} />
      ) : kind === 'browser' ? (
        <div className="engine-opts">
          <select
            className="select"
            value={browserModel}
            onChange={(e) => llm.set({ browserModel: e.target.value })}
            disabled={!!running || status === 'loading'}
            aria-label="Model"
          >
            {BROWSER_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}, {m.size}
              </option>
            ))}
          </select>
          <small className="muted">
            {hasWebGPU() ? `${model.note}. Downloaded once, then kept in the browser.` : 'This browser has no WebGPU. Use Chrome or Edge, or switch to Ollama.'} For models more
            than ten times bigger,{' '}
            <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
              get the desktop app
            </a>
            .
          </small>
        </div>
      ) : (
        <div className="engine-opts">
          <div className="row">
            <input className="input" value={ollamaUrl} onChange={(e) => llm.set({ ollamaUrl: e.target.value, ollamaModels: [] })} aria-label="Ollama address" />
            <button className="btn" onClick={connectOllama} disabled={status === 'loading'}>
              Connect
            </button>
          </div>
          {ollamaModels.length > 0 && (
            <select className="select" value={ollamaModel} onChange={(e) => llm.set({ ollamaModel: e.target.value })} aria-label="Ollama model">
              {ollamaModels.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          )}
          <small className="muted">
            Start Ollama with <code>OLLAMA_ORIGINS={location.origin}</code> so this page may talk to it.
          </small>
        </div>
      )}
      {status === 'loading' && (
        <div className="engine-status">
          <span>
            {message}
            {progress > 0 && progress < 1 ? `, ${Math.round(progress * 100)}%` : ''}
          </span>
          <div className="progress">
            <i style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
      )}
      {status === 'error' && <p className="engine-error">{message}</p>}

      <div className="row">
        {running === 'report' ? (
          <button className="btn" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        ) : (
          <button className="btn btn-primary" onClick={writeReport} disabled={empty || !!running} title={empty ? 'Tag some clips first' : undefined}>
            {report ? 'Write it again' : 'Write match report'}
          </button>
        )}
        {report && !running && (
          <button className="btn btn-ghost" onClick={() => navigator.clipboard.writeText(report.replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '')).then(() => toast('Report copied'))}>
            Copy text
          </button>
        )}
      </div>
      {report && (
        <article className="report" aria-live="polite">
          <Cited text={report} onCite={onCite} max={insights.length} />
        </article>
      )}

      <h3>Ask about this match</h3>
      <div className="chat">
        {chat.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === 'assistant' ? m.content ? <Cited text={m.content} onCite={onCite} max={insights.length} /> : <p className="muted">Thinking…</p> : <p>{m.content}</p>}
          </div>
        ))}
        <div ref={chatEnd} />
      </div>
      {chat.length === 0 && !empty && (
        <div className="starters">
          {starters.map((s) => (
            <button key={s} className="btn btn-sm btn-ghost" onClick={() => ask(s)} disabled={!!running}>
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          ask(q);
        }}
      >
        <input
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={empty ? 'Tag some clips first' : 'Ask a question'}
          disabled={empty}
          aria-label="Question"
        />
        {running === 'chat' ? (
          <button type="button" className="btn" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        ) : (
          <button className="btn" type="submit" disabled={empty || !q.trim() || !!running} aria-label="Ask">
            <Send />
          </button>
        )}
      </form>
      <p className="muted small">Small models make mistakes. The numbers link to the findings, so you can check each claim against the clips.</p>
    </section>
  );
}

// ------------------------------------------------------------------ desktop models

const gb = (n: number) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;

function DesktopModels({ busy }: { busy: boolean }) {
  const chosen = useLlm((s) => s.desktopModel);
  const thinking = useLlm((s) => s.thinking);
  const [info, setInfo] = useState<DesktopInfo | null>(null);
  const [progress, setProgress] = useState<{ id: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () =>
    desktop!.llm
      .info()
      .then((i) => {
        setInfo(i);
        // Pick a sensible default: the biggest downloaded model that fits, else the best fit for this machine.
        if (!llm.get().desktopModel || !i.models.some((m) => m.id === llm.get().desktopModel)) {
          const fits = i.models.filter((m) => m.minVram <= Math.max(i.machine.vram, 0));
          const pick = i.models.find((m) => m.downloaded) ?? fits[0] ?? i.models[i.models.length - 1];
          if (pick) llm.set({ desktopModel: pick.id });
        }
      })
      .catch((e) => setError(String(e?.message ?? e)));

  useEffect(() => {
    refresh();
    return desktop!.llm.onProgress((m) => setProgress(m));
  }, []);

  if (!info) return <p className="muted small">{error ?? 'Checking this computer…'}</p>;
  const best = info.models.filter((m) => m.minVram <= info.machine.vram).map((m) => m.id);
  const gpuName = info.machine.gpu ? String(info.machine.gpu).toUpperCase() : 'none found';

  const download = async (id: string) => {
    setError(null);
    setProgress({ id, done: 0, total: 0 });
    try {
      await desktop!.llm.download(id);
    } catch (e) {
      if (!String((e as Error).message).includes('abort')) setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    }
    setProgress(null);
    refresh();
  };

  return (
    <div className="engine-opts desktop-models">
      <small className="muted">
        Graphics: {gpuName}
        {info.machine.vram ? `, ${gb(info.machine.vram)}` : ''}. Memory: {gb(info.machine.ram)}.
      </small>
      <ul role="radiogroup" aria-label="Model">
        {info.models.map((m) => {
          const p = progress?.id === m.id ? progress : null;
          return (
            <li key={m.id} className={chosen === m.id ? 'on' : ''}>
              <label>
                <input type="radio" name="desktop-model" checked={chosen === m.id} onChange={() => llm.set({ desktopModel: m.id })} disabled={busy} />
                <span>
                  <strong>{m.label}</strong>
                  {best[0] === m.id && <em>Best fit here</em>}
                  <small>
                    {gb(m.size)}. {m.needs}. {m.note}
                  </small>
                </span>
              </label>
              {p ? (
                <div className="dl">
                  <div className="progress">
                    <i style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
                  </div>
                  <small>
                    {p.total ? `${gb(p.done)} of ${gb(p.total)}` : 'Starting'}
                    <button className="btn btn-sm btn-ghost" onClick={() => desktop!.llm.cancelDownload()}>
                      Cancel
                    </button>
                  </small>
                </div>
              ) : m.downloaded ? (
                <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => desktop!.llm.remove(m.id).then(refresh)} title="Delete the model file to free space">
                  Remove
                </button>
              ) : (
                <button className="btn btn-sm" disabled={!!progress || busy} onClick={() => download(m.id)}>
                  Download
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <label className="check small">
        <input type="checkbox" checked={thinking} onChange={(e) => llm.set({ thinking: e.target.checked })} />
        <span>
          Let it think first
          <small>Slower, and usually a sharper report.</small>
        </span>
      </label>
      {error && <p className="engine-error">{error}</p>}
    </div>
  );
}

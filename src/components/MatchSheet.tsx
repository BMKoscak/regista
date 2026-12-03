import { useMemo, useState } from 'react';
import { downloadBlob, selectEvent, slug } from '../lib/actions';
import { matchCard } from '../lib/card';
import { markColor } from '../lib/color';
import { countsByTag, eventsCsv, eventsInPeriod, flowBuckets, goals, minuteOf, playerRows } from '../lib/stats';
import { store, useApp } from '../lib/store';
import { Side } from '../lib/types';
import { Download } from './Icons';

export function MatchSheet() {
  const project = useApp((s) => s.project!);
  const [period, setPeriod] = useState<'all' | string>('all');
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const events = useMemo(() => eventsInPeriod(project, period), [project, period]);
  const g = goals(project, events);
  const rows = countsByTag(project, events).filter((r) => r.tag.id !== g?.tagId);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.home, r.away)));
  const color: Record<Side, string> = { home: markColor(project.teams.home.color), away: markColor(project.teams.away.color) };
  const flow = flowBuckets(project, events, 5);
  const fmax = Math.max(1, ...flow.buckets.map((b) => Math.max(b.home, b.away)));
  const periodLabel = period === 'all' ? (project.periods.length ? 'Full match' : '') : project.periods.find((p) => p.id === period)?.label ?? '';
  const goalEvents = g ? events.filter((e) => e.tagId === g.tagId).sort((a, b) => a.time - b.time) : [];

  if (!project.events.length) {
    return (
      <main className="page">
        <div className="sheet">
          <div className="page-head">
            <h1>Match sheet</h1>
          </div>
          <p className="sheet-empty">
            The match sheet fills in as you tag. Go to Analyse, play the match and press a tag key whenever something happens. Counts per team, the flow of
            the match and player numbers appear here.
          </p>
          <button className="btn btn-primary" onClick={() => store.set({ view: 'analyse' })}>
            Start tagging
          </button>
        </div>
      </main>
    );
  }

  const fw = 1000;
  const fh = 132;
  const mid = fh / 2;
  const slot = flow.buckets.length ? fw / flow.buckets.length : fw;
  const bw = Math.min(24, slot - 6);
  const minLo = flow.buckets[0]?.from ?? 0;
  const minHi = (flow.buckets[flow.buckets.length - 1]?.from ?? 0) + flow.size;
  const xOfMin = (m: number) => ((m - minLo) / Math.max(1, minHi - minLo)) * fw;

  return (
    <main className="page">
      <div className="sheet">
        <div className="score-head">
          <div className="team" style={{ '--team': project.teams.home.color } as React.CSSProperties}>
            <i />
            {project.teams.home.name}
          </div>
          {g ? (
            <div className="score" aria-label={`Score ${g.home} to ${g.away}`}>
              {g.home}–{g.away}
            </div>
          ) : (
            <div className="muted h-cond" style={{ fontSize: 28 }}>
              v
            </div>
          )}
          <div className="team away" style={{ '--team': project.teams.away.color } as React.CSSProperties}>
            {project.teams.away.name}
            <i />
          </div>
        </div>

        <div className="sheet-meta">
          {project.periods.length > 1 ? (
            <div className="seg" role="group" aria-label="Period">
              <button aria-pressed={period === 'all'} onClick={() => setPeriod('all')}>
                Full match
              </button>
              {project.periods.map((p) => (
                <button key={p.id} aria-pressed={period === p.id} onClick={() => setPeriod(p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
          ) : (
            <span className="muted">{events.length} tagged events</span>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => downloadBlob(new Blob([eventsCsv(project)], { type: 'text/csv' }), `${slug(project.title)}-events.csv`)}>
              <Download /> Events as CSV
            </button>
            <button className="btn btn-primary" onClick={async () => downloadBlob(await matchCard(project, events, periodLabel), `${slug(project.title)}-match-card.png`)}>
              <Download /> Match card image
            </button>
          </div>
        </div>

        <div className="sheet-grid">
          <section aria-labelledby="cmp-h">
            <h2 id="cmp-h">Team comparison</h2>
            {rows.map((r) => (
              <div className="vs-row" key={r.tag.id} title={`${r.tag.name}: ${project.teams.home.name} ${r.home}, ${project.teams.away.name} ${r.away}`}>
                <span className="n">{r.home}</span>
                <div className="bar l" style={{ '--team': color.home } as React.CSSProperties}>
                  <div style={{ width: `${(r.home / max) * 100}%`, borderRadius: '4px 0 0 4px' }} />
                </div>
                <span className="lbl">{r.tag.name}</span>
                <div className="bar r" style={{ '--team': color.away } as React.CSSProperties}>
                  <div style={{ width: `${(r.away / max) * 100}%`, borderRadius: '0 4px 4px 0' }} />
                </div>
                <span className="n r">{r.away}</span>
              </div>
            ))}
          </section>

          <section aria-labelledby="flow-h">
            <h2 id="flow-h">Match flow</h2>
            <p className="muted" style={{ margin: '-4px 0 10px', fontSize: 13, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <span>Tagged events per five minutes.</span>
              <span>
                <i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: color.home, marginRight: 5 }} />
                {project.teams.home.name} above the line
              </span>
              <span>
                <i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: color.away, marginRight: 5 }} />
                {project.teams.away.name} below
              </span>
            </p>
            <div className="flow" onMouseLeave={() => setTip(null)}>
              <svg viewBox={`0 0 ${fw} ${fh}`} preserveAspectRatio="none" role="img" aria-label="Events per five minutes for each team">
                <line x1={0} x2={fw} y1={mid} y2={mid} stroke="var(--chalk-2)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                {flow.buckets.map((b, i) => {
                  const x = i * slot + (slot - bw) / 2;
                  const hh = (b.home / fmax) * (mid - 14);
                  const ah = (b.away / fmax) * (mid - 14);
                  const label = `${b.from}' to ${b.from + flow.size}': ${project.teams.home.short} ${b.home}, ${project.teams.away.short} ${b.away}`;
                  return (
                    <g
                      key={b.from}
                      onMouseMove={(e) => {
                        const r = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                        setTip({ x: e.clientX - r.left, y: e.clientY - r.top, text: label });
                      }}
                    >
                      <rect x={i * slot} y={0} width={slot} height={fh} fill="transparent" />
                      {hh > 0 && <path d={`M${x},${mid - 2} v${-hh + 4} q0,-4 4,-4 h${bw - 8} q4,0 4,4 v${hh - 4} z`} fill={color.home} />}
                      {ah > 0 && <path d={`M${x},${mid + 2} v${ah - 4} q0,4 4,4 h${bw - 8} q4,0 4,-4 v${-ah + 4} z`} fill={color.away} />}
                    </g>
                  );
                })}
                {goalEvents.map((e) => (
                  <circle key={e.id} cx={xOfMin(minuteOf(project, e.time))} cy={mid} r={6} fill="var(--bib)" stroke="var(--tunnel)" strokeWidth={2}>
                    <title>Goal, {project.teams[e.team].name}</title>
                  </circle>
                ))}
              </svg>
              {tip && (
                <div
                  role="tooltip"
                  style={{ position: 'absolute', left: Math.min(tip.x + 12, 9999), top: tip.y - 34, pointerEvents: 'none', background: 'var(--flood)', color: 'var(--night)', padding: '4px 8px', borderRadius: 4, fontSize: 12, whiteSpace: 'nowrap' }}
                >
                  {tip.text}
                </div>
              )}
            </div>
            <div className="muted" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginTop: 4 }}>
              <span>{Math.round(minLo)}'</span>
              <span>Lime dots mark goals</span>
              <span>{Math.round(minHi)}'</span>
            </div>

            {goalEvents.length > 0 && (
              <>
                <h2>Goals</h2>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {goalEvents.map((e) => {
                    const pl = project.teams[e.team].players.find((x) => x.id === e.playerId);
                    return (
                      <li key={e.id} style={{ padding: '6px 0', borderTop: '1px solid var(--chalk)', display: 'flex', gap: 10 }}>
                        <span className="h-cond" style={{ width: 40 }}>
                          {Math.floor(minuteOf(project, e.time)) + 1}'
                        </span>
                        <span style={{ color: project.teams[e.team].color, fontWeight: 600, width: 44 }}>{project.teams[e.team].short}</span>
                        <span>{pl ? `${pl.number} ${pl.name}` : 'Scorer not tagged'}</span>
                        <span style={{ flex: 1 }} />
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={() => {
                            store.set({ view: 'analyse' });
                            setTimeout(() => selectEvent(e.id), 50);
                          }}
                        >
                          Watch
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        </div>

        <h2>Players</h2>
        <div className="sheet-grid">
          {(['home', 'away'] as Side[]).map((side) => {
            const { usedTags, rows: prs } = playerRows(project, side, events);
            const team = project.teams[side];
            return (
              <section key={side} aria-label={`${team.name} players`} style={{ '--team': team.color } as React.CSSProperties}>
                <h3 className="h-cond" style={{ margin: '0 0 6px', fontSize: 18 }}>
                  {team.name}
                </h3>
                {prs.length === 0 ? (
                  <p className="muted" style={{ fontSize: 13 }}>
                    {team.players.length ? 'No clips have a player attached yet. Type a shirt number right after tagging.' : 'Add this squad under Squads to count actions per player.'}
                  </p>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="players-table">
                      <thead>
                        <tr>
                          <th>Player</th>
                          {usedTags.map((t) => (
                            <th key={t.id}>{t.name}</th>
                          ))}
                          <th>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {prs.map((r) => (
                          <tr key={r.player.id}>
                            <td>
                              <span className="pn">{r.player.number}</span> {r.player.name}
                            </td>
                            {r.counts.map((n, i) => (
                              <td key={i} className={n ? '' : 'zero'}>
                                {n}
                              </td>
                            ))}
                            <td>
                              <b>{r.total}</b>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}

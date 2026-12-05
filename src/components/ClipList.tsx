import { useEffect, useMemo, useRef } from 'react';
import { selectEvent } from '../lib/actions';
import { filterEvents, playerLabel, telesInRange } from '../lib/clips';
import { player } from '../lib/player';
import { emptyFilters, store, useApp } from '../lib/store';
import { minuteLabel, timecode } from '../lib/time';
import { Side } from '../lib/types';
import { Film, Pen, Play } from './Icons';
import { SuggestionList } from './Suggestions';
import { openSuggestions } from '../lib/analysis';

export function ClipList() {
  const project = useApp((s) => s.project!);
  const filters = useApp((s) => s.filters);
  const selected = useApp((s) => s.selectedEventId);
  const checked = useApp((s) => s.checked);
  const hasMedia = useApp((s) => !!s.media);
  const list = useMemo(() => filterEvents(project, filters), [project, filters]);
  const listRef = useRef<HTMLUListElement>(null);
  const setF = (patch: Partial<typeof filters>) => store.set({ filters: { ...filters, ...patch } });
  const filtered = filters !== emptyFilters && JSON.stringify(filters) !== JSON.stringify(emptyFilters);
  const usedTags = project.tags.filter((t) => project.events.some((e) => e.tagId === t.id));
  const allPlayers = (['home', 'away'] as Side[]).flatMap((side) => project.teams[side].players.map((pl) => ({ ...pl, side })));

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const reel = checked.length ? list.filter((e) => checked.includes(e.id)) : list;
  const tab = useApp((s) => s.clipTab);
  const scanning = useApp((s) => !!s.scan);
  const nSugg = useMemo(() => openSuggestions(project).length, [project]);

  return (
    <section className="panel clips" aria-label="Clips">
      <div className="panel-head clip-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'clips'} onClick={() => store.set({ clipTab: 'clips' })}>
          Clips
          <span>{filtered ? `${list.length} of ${project.events.length}` : project.events.length}</span>
        </button>
        <button role="tab" data-tour="suggested" aria-selected={tab === 'suggested'} onClick={() => store.set({ clipTab: 'suggested' })}>
          Suggested
          {(nSugg > 0 || scanning) && <span className={nSugg ? 'badge' : ''}>{scanning ? '…' : nSugg}</span>}
        </button>
      </div>
      {tab === 'suggested' ? (
        <SuggestionList />
      ) : (
        <>
          <div className="filters">
            <input
              className="input"
              type="search"
              placeholder="Search tags, players, notes"
              value={filters.query}
              onChange={(e) => setF({ query: e.target.value })}
              aria-label="Search clips"
            />
            {usedTags.length > 0 && (
              <div className="row" role="group" aria-label="Filter by tag">
                {usedTags.map((t) => (
                  <button
                    key={t.id}
                    className="tagchip"
                    style={{ '--tag': t.color } as React.CSSProperties}
                    aria-pressed={filters.tags.includes(t.id)}
                    onClick={() => setF({ tags: filters.tags.includes(t.id) ? filters.tags.filter((x) => x !== t.id) : [...filters.tags, t.id] })}
                  >
                    <i />
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            <div className="row">
              <div className="seg" role="group" aria-label="Filter by team">
                <button aria-pressed={filters.team === 'all'} onClick={() => setF({ team: 'all', playerId: null })}>
                  Both
                </button>
                {(['home', 'away'] as Side[]).map((s) => (
                  <button key={s} aria-pressed={filters.team === s} onClick={() => setF({ team: s, playerId: null })}>
                    {project.teams[s].short}
                  </button>
                ))}
              </div>
              {project.periods.length > 1 && (
                <select className="select" style={{ height: 30 }} value={filters.period} onChange={(e) => setF({ period: e.target.value })} aria-label="Filter by period">
                  <option value="all">Whole match</option>
                  {project.periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {allPlayers.length > 0 && (
              <div className="row">
                <select
                  className="select"
                  style={{ height: 30, flex: 1 }}
                  value={filters.playerId ?? ''}
                  onChange={(e) => setF({ playerId: e.target.value || null })}
                  aria-label="Filter by player"
                >
                  <option value="">All players</option>
                  {allPlayers
                    .filter((p) => filters.team === 'all' || p.side === filters.team)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {project.teams[p.side].short} {p.number} {p.name}
                      </option>
                    ))}
                </select>
                {filtered && (
                  <button className="btn btn-sm btn-ghost" onClick={() => store.set({ filters: emptyFilters })}>
                    Clear filters
                  </button>
                )}
              </div>
            )}
          </div>

          {list.length === 0 ? (
            <p className="empty-note">
              {project.events.length === 0
                ? 'No clips yet. Play the match and press a tag key, or click a tag on the right, whenever something happens.'
                : 'No clips match these filters.'}
            </p>
          ) : (
            <ul className="cliplist" ref={listRef} role="listbox" aria-label="Clips">
              {list.map((e) => {
                const tag = project.tags.find((t) => t.id === e.tagId);
                const pl = playerLabel(project, e);
                const drawn = telesInRange(project, e.start, e.end).length > 0;
                return (
                  <li
                    key={e.id}
                    className="clip"
                    role="option"
                    aria-selected={selected === e.id}
                    style={{ '--tag': tag?.color, '--team': project.teams[e.team].color } as React.CSSProperties}
                    onClick={() => selectEvent(e.id)}
                    onDoubleClick={() => player.playQueue([{ id: e.id, start: e.start, end: e.end }])}
                  >
                    <input
                      type="checkbox"
                      aria-label="Include in reel"
                      checked={checked.includes(e.id)}
                      onClick={(ev) => ev.stopPropagation()}
                      onChange={() => store.set({ checked: checked.includes(e.id) ? checked.filter((c) => c !== e.id) : [...checked, e.id] })}
                    />
                    <div className="main">
                      <span className="dot" />
                      <strong>{tag?.name ?? 'Tag'}</strong>
                      <span className="team">{project.teams[e.team].short}</span>
                      {pl && <span className="who">{pl}</span>}
                      {drawn && (
                        <span className="drawn" title="Has drawings">
                          <Pen />
                        </span>
                      )}
                    </div>
                    <div className="when">
                      {minuteLabel(e.time, project.periods)}
                      <small>{timecode(e.end - e.start)}</small>
                    </div>
                    {e.note && <div className="note">{e.note}</div>}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="clips-foot">
            <button className="btn" disabled={!hasMedia || reel.length === 0} onClick={() => player.playQueue(reel.map((e) => ({ id: e.id, start: e.start, end: e.end })))}>
              <Play /> Play {checked.length ? 'ticked' : filtered ? 'filtered' : 'all'}
            </button>
            <button className="btn" disabled={!hasMedia || reel.length === 0} onClick={() => store.set({ dialog: 'export' })}>
              <Film /> Export {checked.length ? 'ticked' : filtered ? 'filtered' : 'reel'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

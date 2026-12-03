import { deleteEvent, setEdgeToPlayhead, updateEvent } from '../lib/actions';
import { player } from '../lib/player';
import { useApp } from '../lib/store';
import { minuteLabel, timecode } from '../lib/time';
import { Side } from '../lib/types';
import { Minus, Plus, Trash } from './Icons';

export function Inspector() {
  const project = useApp((s) => s.project!);
  const id = useApp((s) => s.selectedEventId);
  const buffer = useApp((s) => s.numberBuffer);
  const ev = project.events.find((e) => e.id === id) ?? null;

  if (!ev) {
    return (
      <section className="inspector" aria-label="Selected clip">
        <p className="empty-note" style={{ padding: 0 }}>
          Select a clip to change its team, player, length or note. New tags are selected automatically.
        </p>
      </section>
    );
  }
  const tag = project.tags.find((t) => t.id === ev.tagId);
  const team = project.teams[ev.team];
  const nudge = (edge: 'start' | 'end', d: number) => {
    const v = Math.round((ev[edge] + d) * 1000) / 1000;
    if (edge === 'start') updateEvent(ev.id, { start: Math.max(0, Math.min(v, ev.end - 0.2)) }, 'nudge' + ev.id);
    else updateEvent(ev.id, { end: Math.min(player.duration || v, Math.max(v, ev.start + 0.2)) }, 'nudge' + ev.id);
  };

  return (
    <section className="inspector" aria-label="Selected clip" style={{ '--tag': tag?.color } as React.CSSProperties}>
      <h3>
        <span className="dot" />
        <select className="select" value={ev.tagId} onChange={(e) => updateEvent(ev.id, { tagId: e.target.value })} aria-label="Tag">
          {project.tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <span className="muted" style={{ fontFamily: 'var(--font)', fontWeight: 400, fontSize: 14 }}>
          at {minuteLabel(ev.time, project.periods)}
        </span>
      </h3>

      <div className="seg" role="group" aria-label="Team">
        {(['home', 'away'] as Side[]).map((s) => (
          <button key={s} aria-pressed={ev.team === s} onClick={() => updateEvent(ev.id, { team: s, playerId: null })}>
            {project.teams[s].name}
          </button>
        ))}
      </div>

      <div>
        <span className="label">Player {buffer && <b style={{ color: 'var(--bib)' }}>#{buffer}</b>}</span>
        {team.players.length ? (
          <div className="chips">
            {[...team.players]
              .sort((a, b) => a.number - b.number)
              .map((pl) => (
                <button
                  key={pl.id}
                  className="chip"
                  aria-pressed={ev.playerId === pl.id}
                  title={pl.name}
                  onClick={() => updateEvent(ev.id, { playerId: ev.playerId === pl.id ? null : pl.id })}
                >
                  {pl.number}
                </button>
              ))}
          </div>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Add {team.name}'s squad in Squads to tag players.
          </p>
        )}
        {ev.playerId && <p style={{ margin: '6px 0 0', fontSize: 13 }}>{team.players.find((p) => p.id === ev.playerId)?.name}</p>}
      </div>

      <div className="times">
        {(['start', 'end'] as const).map((edge) => (
          <div className="time-field" key={edge}>
            <span className="label">{edge === 'start' ? 'Clip starts' : 'Clip ends'}</span>
            <div className="ctl">
              <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => nudge(edge, -0.5)} aria-label={`${edge} half a second earlier`}>
                <Minus />
              </button>
              <span className="val">{timecode(ev[edge])}</span>
              <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => nudge(edge, 0.5)} aria-label={`${edge} half a second later`}>
                <Plus />
              </button>
            </div>
            <button className="btn btn-sm" onClick={() => setEdgeToPlayhead(edge)}>
              Set to playhead
            </button>
          </div>
        ))}
      </div>

      <label className="field">
        <span className="label">Note</span>
        <textarea
          className="textarea"
          rows={2}
          value={ev.note}
          placeholder="What should the player see in this clip?"
          onChange={(e) => updateEvent(ev.id, { note: e.target.value }, 'note' + ev.id)}
        />
      </label>

      <div className="row">
        <button className="btn btn-sm" onClick={() => player.playQueue([{ id: ev.id, start: ev.start, end: ev.end }])}>
          Play clip
        </button>
        <span style={{ flex: 1 }} />
        <button className="btn btn-sm btn-ghost btn-danger" onClick={() => deleteEvent(ev.id)}>
          <Trash /> Delete
        </button>
      </div>
    </section>
  );
}

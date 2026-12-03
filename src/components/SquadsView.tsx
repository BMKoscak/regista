import { useState } from 'react';
import { commit, useApp } from '../lib/store';
import { TEAM_COLORS } from '../lib/templates';
import { Player, Side, uid } from '../lib/types';
import { Plus, Trash } from './Icons';

/** Turn "7 Novak", "10. Petek" or "Kos, 3" lines into players. */
export function parseRoster(text: string): Omit<Player, 'id'>[] {
  const out: Omit<Player, 'id'>[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let m = line.match(/^#?(\d{1,2})[.)\s,:-]+(.+)$/);
    if (m) {
      out.push({ number: Number(m[1]), name: m[2].trim() });
      continue;
    }
    m = line.match(/^(.+?)[\s,:-]+#?(\d{1,2})$/);
    if (m) out.push({ number: Number(m[2]), name: m[1].trim() });
  }
  return out;
}

function Squad({ side }: { side: Side }) {
  const team = useApp((s) => s.project!.teams[side]);
  const events = useApp((s) => s.project!.events);
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const set = (patch: Partial<typeof team>, merge?: string) => commit((p) => ({ ...p, teams: { ...p.teams, [side]: { ...p.teams[side], ...patch } } }), merge);
  const setPlayer = (id: string, patch: Partial<Player>) =>
    commit((p) => ({ ...p, teams: { ...p.teams, [side]: { ...p.teams[side], players: p.teams[side].players.map((x) => (x.id === id ? { ...x, ...patch } : x)) } } }), 'pl' + id + Object.keys(patch)[0]);
  const nextNumber = () => {
    const used = new Set(team.players.map((p) => p.number));
    for (let n = 1; n < 100; n++) if (!used.has(n)) return n;
    return 0;
  };
  const counts = new Map<string, number>();
  for (const e of events) if (e.playerId) counts.set(e.playerId, (counts.get(e.playerId) ?? 0) + 1);

  return (
    <section className="squad" style={{ '--team': team.color } as React.CSSProperties} aria-label={`${side === 'home' ? 'Home' : 'Away'} team`}>
      <div className="team-fields">
        <label className="field">
          <span className="label">{side === 'home' ? 'Home team' : 'Away team'}</span>
          <input className="input" value={team.name} onChange={(e) => set({ name: e.target.value }, 'name' + side)} />
        </label>
        <label className="field">
          <span className="label">Short name</span>
          <input className="input" value={team.short} maxLength={4} onChange={(e) => set({ short: e.target.value.toUpperCase() }, 'short' + side)} />
        </label>
      </div>
      <div className="field">
        <span className="label">Colour on the timeline, tag pad and reels</span>
        <div className="row" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          {TEAM_COLORS.map((c) => (
            <button key={c} className="swatch" style={{ background: c }} aria-pressed={team.color.toLowerCase() === c.toLowerCase()} aria-label={`Colour ${c}`} onClick={() => set({ color: c })} />
          ))}
          <input type="color" value={team.color} onChange={(e) => set({ color: e.target.value.toUpperCase() }, 'color' + side)} aria-label="Custom colour" style={{ width: 30, height: 26, border: 0, background: 'none' }} />
        </div>
      </div>

      <div>
        <span className="label">Players ({team.players.length})</span>
        {team.players.length > 0 && (
          <table>
            <tbody>
              {[...team.players]
                .sort((a, b) => a.number - b.number)
                .map((pl) => (
                  <tr key={pl.id}>
                    <td className="num">
                      <input className="input" type="number" min={0} max={99} value={pl.number} onChange={(e) => setPlayer(pl.id, { number: Number(e.target.value) })} aria-label="Shirt number" />
                    </td>
                    <td className="name">
                      <input className="input" value={pl.name} onChange={(e) => setPlayer(pl.id, { name: e.target.value })} aria-label="Player name" />
                    </td>
                    <td className="counts">{counts.get(pl.id) ? `${counts.get(pl.id)} ${counts.get(pl.id) === 1 ? 'clip' : 'clips'}` : ''}</td>
                    <td className="del">
                      <button
                        className="icon-btn"
                        aria-label={`Remove ${pl.name}`}
                        onClick={() =>
                          commit((p) => ({
                            ...p,
                            teams: { ...p.teams, [side]: { ...p.teams[side], players: p.teams[side].players.filter((x) => x.id !== pl.id) } },
                            events: p.events.map((e) => (e.playerId === pl.id ? { ...e, playerId: null } : e)),
                          }))
                        }
                      >
                        <Trash />
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => set({ players: [...team.players, { id: uid('pl'), number: nextNumber(), name: '' }] })}>
          <Plus /> Add player
        </button>
        <button className="btn btn-ghost" onClick={() => setShowPaste((v) => !v)} aria-expanded={showPaste}>
          Paste a team sheet
        </button>
      </div>
      {showPaste && (
        <div className="field">
          <span className="label">One player per line, number then name. Existing numbers are updated.</span>
          <textarea className="textarea" rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'1 Novak\n2 Kranjc\n4 Horvat'} />
          <button
            className="btn btn-primary"
            disabled={!parseRoster(paste).length}
            onClick={() => {
              const rows = parseRoster(paste);
              commit((p) => {
                const players = [...p.teams[side].players];
                for (const r of rows) {
                  const i = players.findIndex((x) => x.number === r.number);
                  if (i >= 0) players[i] = { ...players[i], name: r.name };
                  else players.push({ id: uid('pl'), ...r });
                }
                return { ...p, teams: { ...p.teams, [side]: { ...p.teams[side], players } } };
              });
              setPaste('');
              setShowPaste(false);
            }}
          >
            Add {parseRoster(paste).length || ''} players
          </button>
        </div>
      )}
    </section>
  );
}

export function SquadsView() {
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Squads</h1>
          <p>Add both teams so you can attach players to clips by shirt number, filter clips by player and see player counts on the match sheet.</p>
        </div>
      </div>
      <div className="squads">
        <Squad side="home" />
        <Squad side="away" />
      </div>
    </main>
  );
}

import { tagAt } from '../lib/actions';
import { store, useApp } from '../lib/store';
import { Side } from '../lib/types';

export function TagPad() {
  const tags = useApp((s) => s.project!.tags);
  const teams = useApp((s) => s.project!.teams);
  const hasMedia = useApp((s) => !!s.media);

  const press = (tagId: string, side: Side, el: HTMLElement) => {
    tagAt(tagId, side);
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  };

  return (
    <section className="pad" aria-labelledby="pad-h">
      <div className="panel-head" style={{ padding: '10px 0 6px' }}>
        <h2 id="pad-h">Tag</h2>
        <button className="btn btn-ghost btn-sm" onClick={() => store.set({ dialog: 'tags' })}>
          Edit tags
        </button>
      </div>
      <div className="pad-head">
        {(['home', 'away'] as Side[]).map((side) => (
          <div key={side} className="pad-team" style={{ '--team': teams[side].color } as React.CSSProperties}>
            {teams[side].name}
            <small>{side === 'home' ? 'key' : 'Shift + key'}</small>
          </div>
        ))}
      </div>
      <div className="pad-grid">
        {tags.map((t) =>
          (['home', 'away'] as Side[]).map((side) => (
            <button
              key={t.id + side}
              data-tagkey={`${t.id}-${side}`}
              className="tagkey"
              disabled={!hasMedia}
              style={{ '--tag': t.color } as React.CSSProperties}
              onClick={(e) => press(t.id, side, e.currentTarget)}
              title={`Tag ${t.name} for ${teams[side].name}: ${t.pre}s before to ${t.post}s after`}
            >
              <span className="name">{t.name}</span>
              <span className="kbd">{side === 'home' ? t.key : t.key.toUpperCase()}</span>
            </button>
          )),
        )}
      </div>
      <div className="pad-foot">
        <span>After tagging, type a shirt number to add the player.</span>
      </div>
    </section>
  );
}

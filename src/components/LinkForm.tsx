import { useState } from 'react';
import { openLink } from '../lib/actions';

export function LinkForm({ label = 'Open link', compact = false }: { label?: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={`link-form ${compact ? 'compact' : ''}`}
      onSubmit={async (e) => {
        e.preventDefault();
        const input = e.currentTarget.elements.namedItem('link') as HTMLInputElement;
        setBusy(true);
        const ok = await openLink(input.value);
        setBusy(false);
        if (ok) input.value = '';
      }}
    >
      <input className="input" name="link" type="url" required placeholder="Paste a YouTube or video link" aria-label="Video link" disabled={busy} />
      <button className="btn" disabled={busy}>
        {busy ? 'Opening…' : label}
      </button>
    </form>
  );
}

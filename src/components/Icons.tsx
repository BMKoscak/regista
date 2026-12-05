import { JSX, SVGProps } from 'react';

const base = (p: SVGProps<SVGSVGElement>) => ({
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  ...p,
});

type I = (p: SVGProps<SVGSVGElement>) => JSX.Element;

export const Play: I = (p) => (
  <svg {...base(p)}><path d="M7 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L8.5 4.64A1 1 0 0 0 7 5.5z" fill="currentColor" stroke="none" /></svg>
);
export const Pause: I = (p) => (
  <svg {...base(p)}><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" /></svg>
);
export const StepBack: I = (p) => <svg {...base(p)}><path d="M15 6l-6 6 6 6" /><path d="M6 6v12" /></svg>;
export const StepFwd: I = (p) => <svg {...base(p)}><path d="M9 6l6 6-6 6" /><path d="M18 6v12" /></svg>;
export const Undo: I = (p) => <svg {...base(p)}><path d="M9 14L4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>;
export const Redo: I = (p) => <svg {...base(p)}><path d="M15 14l5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></svg>;
export const Pen: I = (p) => <svg {...base(p)}><path d="M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4z" /></svg>;
export const Cursor: I = (p) => <svg {...base(p)}><path d="M5 3l14 8-6 2-3 6z" /></svg>;
export const Arrow: I = (p) => <svg {...base(p)}><path d="M5 19L19 5" /><path d="M10 5h9v9" /></svg>;
export const RunArrow: I = (p) => <svg {...base(p)}><path d="M5 19l2.5-2.5M10 14l2-2M14.5 9.5L19 5" /><path d="M10 5h9v9" /></svg>;
export const Spot: I = (p) => <svg {...base(p)}><ellipse cx="12" cy="17" rx="8" ry="3" /><path d="M7 16L9.5 5h5L17 16" opacity=".5" /></svg>;
export const Zone: I = (p) => <svg {...base(p)}><path d="M4 8l7-4 9 5-3 10-11-2z" strokeDasharray="3 2.5" /></svg>;
export const Link: I = (p) => <svg {...base(p)}><circle cx="5" cy="17" r="2" /><circle cx="12" cy="8" r="2" /><circle cx="19" cy="15" r="2" /><path d="M6.3 15.4l4.4-5.8M13.6 9.3l3.8 4.3" /></svg>;
export const Text: I = (p) => <svg {...base(p)}><path d="M5 6V4h14v2M12 4v16M9 20h6" /></svg>;
export const Trash: I = (p) => <svg {...base(p)}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>;
export const Check: I = (p) => <svg {...base(p)}><path d="M5 12l5 5 9-10" /></svg>;
export const Close: I = (p) => <svg {...base(p)}><path d="M6 6l12 12M18 6L6 18" /></svg>;
export const Film: I = (p) => <svg {...base(p)}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>;
export const Download: I = (p) => <svg {...base(p)}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>;
export const Upload: I = (p) => <svg {...base(p)}><path d="M12 20V9M7 14l5-5 5 5M5 4h14" /></svg>;
export const Keyboard: I = (p) => <svg {...base(p)}><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" /></svg>;
export const Clock: I = (p) => <svg {...base(p)}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg>;
export const Plus: I = (p) => <svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>;
export const Minus: I = (p) => <svg {...base(p)}><path d="M5 12h14" /></svg>;
export const Fit: I = (p) => <svg {...base(p)}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>;
export const Folder: I = (p) => <svg {...base(p)}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
export const Github: I = (p) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" {...p}><path fill="currentColor" d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.6 9.6 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.93.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2z" /></svg>
);

/** The Regista mark: a pitch whose centre circle is a play button. */
export function Mark(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 160 110" aria-hidden="true" {...p}>
      <g fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round">
        <rect x="6" y="6" width="148" height="98" rx="8" />
        <path d="M80 6v24M80 80v24" />
        <circle cx="80" cy="55" r="25" />
      </g>
      <path d="M72 42v26c0 1.8 2 2.9 3.5 1.9l20.6-13c1.4-.9 1.4-3 0-3.8L75.5 40.1C74 39.1 72 40.2 72 42z" fill="var(--bib)" />
    </svg>
  );
}
/** Sound wave crossing an eye: the scan listens and watches. */
export const Scan: I = (p) => (
  <svg {...base(p)}><path d="M2 12h3l2-5 3 10 3-8 2 6 2-3h5" /></svg>
);
export const Swap: I = (p) => <svg {...base(p)}><path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" /></svg>;
export const Players: I = (p) => (
  <svg {...base(p)}><ellipse cx="7" cy="18" rx="4" ry="1.6" /><ellipse cx="17" cy="15" rx="4" ry="1.6" /><path d="M7 16V9M17 13V6" /></svg>
);
export const Follow: I = (p) => (
  <svg {...base(p)}><ellipse cx="17" cy="17" rx="4" ry="1.8" /><path d="M3 20c2-1 3-3 5-5s4-3 7-2.5" strokeDasharray="2 3" /></svg>
);
export const Spark: I = (p) => <svg {...base(p)}><path d="M4 18l5-6 4 3 7-9" /><circle cx="20" cy="6" r="1.5" fill="currentColor" stroke="none" /></svg>;
export const Send: I = (p) => <svg {...base(p)}><path d="M5 12h13M13 6l6 6-6 6" /></svg>;
export const Search: I = (p) => <svg {...base(p)}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>;
export const Help: I = (p) => (
  <svg {...base(p)}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6" /><circle cx="12" cy="17" r=".9" fill="currentColor" stroke="none" /></svg>
);
/** A training cone, for the walkthrough. */
export const Cone: I = (p) => <svg {...base(p)}><path d="M9.5 4h5l4.5 15h-14z" /><path d="M7.6 11h8.8M6.4 15h11.2M3 19h18" /></svg>;
export const Shirt: I = (p) => <svg {...base(p)}><path d="M9 4l-5 3 2 4 2-1v10h8V10l2 1 2-4-5-3a3 3 0 0 1-6 0z" /></svg>;
export const Sheet: I = (p) => <svg {...base(p)}><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" /></svg>;
export const Chevron: I = (p) => <svg {...base(p)}><path d="M6 9l6 6 6-6" /></svg>;
export const Stop: I = (p) => <svg {...base(p)}><rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" /></svg>;
export const Hold: I = (p) => <svg {...base(p)}><path d="M12 3v3M12 18v3" /><rect x="7" y="7" width="10" height="10" rx="2" /><path d="M10.5 10v4M13.5 10v4" /></svg>;
export const Log: I = (p) => <svg {...base(p)}><path d="M5 4h10l4 4v12H5z" /><path d="M15 4v4h4M8 12h8M8 16h5" /></svg>;
/** A video camera with a spark: the AI camera. */
export const AiCamera: I = (p) => (
  <svg {...base(p)}><rect x="3" y="7" width="13" height="11" rx="2" /><path d="M16 11l5-3v9l-5-3" /><path d="M7.5 10.5l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" fill="currentColor" stroke="none" /></svg>
);
export const Phone: I = (p) => <svg {...base(p)}><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></svg>;
export const Frame: I = (p) => <svg {...base(p)}><rect x="3" y="6" width="18" height="12" rx="2" /></svg>;

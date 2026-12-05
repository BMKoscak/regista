import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { selectEvent, updateEvent } from '../lib/actions';
import { player, useTime } from '../lib/player';
import { store, useApp } from '../lib/store';
import { openSuggestions, selectSuggestion } from '../lib/analysis';
import { matchClockAt, timecode } from '../lib/time';
import { Fit, Minus, Plus } from './Icons';

const LABEL_W = 116;
const RULER_H = 26;

type Drag =
  | { kind: 'scrub' }
  | { kind: 'edge'; id: string; edge: 'start' | 'end' }
  | { kind: 'move'; id: string; x0: number; start: number; end: number; time: number; moved: boolean }
  | null;

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function niceStep(secondsPerPx: number) {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((s) => s / secondsPerPx >= 70) ?? 3600;
}

export function Timeline() {
  const project = useApp((s) => s.project!);
  const selected = useApp((s) => s.selectedEventId);
  const selectedSugg = useApp((s) => s.selectedSuggestionId);
  const time = useTime();
  const duration = project.video?.duration || player.duration || 60;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 180 });
  const [view, setView] = useState({ start: 0, end: duration });
  const drag = useRef<Drag>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  useEffect(() => setView({ start: 0, end: duration }), [duration]);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Follow the playhead while playing.
  useEffect(() => {
    if (!player.playing || drag.current) return;
    const span = view.end - view.start;
    if (time > view.end || time < view.start) {
      const start = Math.max(0, Math.min(duration - span, time - span * 0.1));
      setView({ start, end: start + span });
    }
  }, [time]);

  const tags = project.tags;
  const ghosts = openSuggestions(project)
    .map((sg) => {
      const lane = tags.findIndex((t) => t.name.toLowerCase() === sg.tag.toLowerCase());
      if (lane < 0) return null;
      const tag = tags[lane];
      return { id: sg.id, lane, team: sg.team, start: Math.max(0, sg.time - tag.pre), end: sg.time + tag.post, time: sg.time };
    })
    .filter((g): g is NonNullable<typeof g> => g !== null);
  const laneH = Math.max(10, Math.min(26, (size.h - RULER_H - 4) / Math.max(1, tags.length)));
  const plotW = Math.max(10, size.w - LABEL_W - 8);
  const xOf = (t: number) => LABEL_W + ((t - view.start) / (view.end - view.start)) * plotW;
  const tOf = (x: number) => view.start + ((x - LABEL_W) / plotW) * (view.end - view.start);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const C = {
      flood2: css('--flood-2'),
      night: css('--night'),
      tunnel: css('--tunnel'),
      chalk: css('--chalk'),
      chalk2: css('--chalk-2'),
      flood: css('--flood'),
      mist: css('--mist'),
      bib: css('--bib'),
      marker: css('--marker'),
    };
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.font = '500 11px Barlow';
    ctx.textBaseline = 'middle';

    // Ruler.
    ctx.fillStyle = '#0f1211';
    ctx.fillRect(0, 0, size.w, RULER_H);
    // Crowd noise from the scan, as a faint ridge along the ruler.
    const ex = project.analysis?.excitement;
    if (ex?.length) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(LABEL_W, 0, plotW + 8, RULER_H);
      ctx.clip();
      ctx.beginPath();
      ctx.moveTo(xOf(0), RULER_H);
      const s0 = Math.max(0, Math.floor(view.start) - 1);
      const s1 = Math.min(ex.length - 1, Math.ceil(view.end) + 1);
      for (let t = s0; t <= s1; t++) ctx.lineTo(xOf(t + 0.5), RULER_H - Math.max(0, Math.min(1, ex[t] / 14)) * (RULER_H - 4));
      ctx.lineTo(xOf(s1 + 1), RULER_H);
      ctx.closePath();
      ctx.fillStyle = 'rgba(200,242,64,0.13)';
      ctx.fill();
      ctx.restore();
    }
    const step = niceStep((view.end - view.start) / plotW);
    const first = Math.ceil(view.start / step) * step;
    ctx.strokeStyle = C.chalk;
    for (let t = first; t <= view.end; t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 7);
      ctx.lineTo(x, size.h);
      ctx.stroke();
      const mc = matchClockAt(t, project.periods);
      ctx.fillStyle = C.mist;
      ctx.fillText(mc === null ? timecode(t) : `${Math.floor(mc / 60)}:${String(Math.floor(mc % 60)).padStart(2, '0')}`, x + 4, 11);
    }
    // Periods.
    for (const p of project.periods) {
      const x = Math.round(xOf(p.videoTime)) + 0.5;
      if (x < LABEL_W || x > size.w) continue;
      ctx.strokeStyle = C.flood;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size.h);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = C.flood;
      ctx.font = '600 11px Barlow';
      ctx.fillText(p.label, x + 4, RULER_H - 6);
      ctx.font = '500 11px Barlow';
    }
    // Drawings as diamonds on the ruler.
    for (const tl of project.telestrations) {
      const x = xOf(tl.time);
      if (x < LABEL_W || x > size.w) continue;
      ctx.fillStyle = C.marker;
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 12);
      ctx.lineTo(x + 5, RULER_H - 7);
      ctx.lineTo(x, RULER_H - 2);
      ctx.lineTo(x - 5, RULER_H - 7);
      ctx.closePath();
      ctx.fill();
    }

    // Lanes.
    tags.forEach((tag, i) => {
      const y = RULER_H + i * laneH;
      ctx.fillStyle = i % 2 ? C.tunnel : '#151a18';
      ctx.fillRect(0, y, size.w, laneH);
      ctx.fillStyle = tag.color;
      ctx.beginPath();
      ctx.arc(15, y + laneH / 2, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = C.flood2;
      ctx.font = `600 ${Math.max(9, Math.min(12, laneH - 3))}px Barlow`;
      ctx.fillText(tag.name, 25, y + laneH / 2 + 1);
      ctx.font = '500 11px Barlow';
      ctx.strokeStyle = C.chalk;
      ctx.beginPath();
      ctx.moveTo(LABEL_W - 0.5, y);
      ctx.lineTo(LABEL_W - 0.5, y + laneH);
      ctx.stroke();
    });
    // Home on the top half of each lane, away on the bottom half.
    ctx.save();
    ctx.beginPath();
    ctx.rect(LABEL_W, RULER_H, plotW + 8, size.h - RULER_H);
    ctx.clip();
    for (const e of project.events) {
      const i = tags.findIndex((t) => t.id === e.tagId);
      if (i < 0) continue;
      const x0 = xOf(e.start);
      const x1 = xOf(e.end);
      if (x1 < LABEL_W || x0 > size.w) continue;
      const y = RULER_H + i * laneH + (e.team === 'home' ? 2 : laneH / 2);
      const h = laneH / 2 - 2;
      ctx.globalAlpha = e.id === selected || e.id === hoverId ? 1 : 0.78;
      ctx.fillStyle = project.teams[e.team].color;
      ctx.beginPath();
      ctx.roundRect(x0, y, Math.max(3, x1 - x0), h, 2);
      ctx.fill();
      // Mark the moment the key was pressed.
      ctx.fillStyle = 'rgba(11,13,12,0.55)';
      ctx.fillRect(xOf(e.time) - 0.5, y, 1.5, h);
      if (e.id === selected) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = C.bib;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x0 - 1, y - 1, Math.max(3, x1 - x0) + 2, h + 2, 3);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
    }
    // Suggestions as dashed outlines where the clip would go.
    ctx.globalAlpha = 1;
    for (const g of ghosts) {
      const x0 = xOf(g.start);
      const x1 = xOf(g.end);
      if (x1 < LABEL_W || x0 > size.w) continue;
      const y = RULER_H + g.lane * laneH + (g.team === 'away' ? laneH / 2 : 2);
      const h = g.team ? laneH / 2 - 2 : laneH - 4;
      const on = g.id === selectedSugg || g.id === hoverId;
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = on ? C.bib : g.team ? project.teams[g.team].color : C.mist;
      ctx.lineWidth = on ? 2 : 1.25;
      ctx.beginPath();
      ctx.roundRect(x0 + 0.5, y + 0.5, Math.max(3, x1 - x0) - 1, h - 1, 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.fillStyle = on ? C.bib : C.flood2;
      ctx.fillRect(xOf(g.time) - 0.5, y + 2, 1.5, h - 4);
    }
    ctx.restore();
    ctx.globalAlpha = 1;

    // Playhead.
    const px = Math.round(xOf(time)) + 0.5;
    if (px >= LABEL_W) {
      ctx.strokeStyle = C.bib;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, size.h);
      ctx.stroke();
      ctx.fillStyle = C.bib;
      ctx.beginPath();
      ctx.moveTo(px - 6, 0);
      ctx.lineTo(px + 6, 0);
      ctx.lineTo(px, 8);
      ctx.closePath();
      ctx.fill();
    }
  });

  const hit = (x: number, y: number) => {
    if (x < LABEL_W || y < RULER_H) return null;
    const lane = Math.floor((y - RULER_H) / laneH);
    const tag = tags[lane];
    if (!tag) return null;
    const half = y - RULER_H - lane * laneH < laneH / 2 ? 'home' : 'away';
    let best = null as null | { id: string; edge: 'start' | 'end' | null; ghost?: true };
    for (const e of project.events) {
      if (e.tagId !== tag.id || e.team !== half) continue;
      const x0 = xOf(e.start);
      const x1 = Math.max(x0 + 3, xOf(e.end));
      if (x >= x0 - 5 && x <= x1 + 5) {
        const edge = Math.abs(x - x0) < 6 ? 'start' : Math.abs(x - x1) < 6 ? 'end' : null;
        if (!best || e.id === selected) best = { id: e.id, edge };
      }
    }
    if (best) return best;
    // Then suggestions, which sit in the same lanes.
    for (const g of ghosts) {
      if (g.lane !== lane) continue;
      if (g.team && g.team !== half) continue;
      if (x >= xOf(g.start) - 4 && x <= Math.max(xOf(g.start) + 3, xOf(g.end)) + 4) return { id: g.id, edge: null, ghost: true as const };
    }
    return null;
  };

  const local = (e: React.PointerEvent | React.WheelEvent) => {
    const b = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };

  const onDown = (e: React.PointerEvent) => {
    const { x, y } = local(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    if (y < RULER_H) {
      const tl = project.telestrations.find((t) => Math.abs(xOf(t.time) - x) < 7);
      if (tl) {
        player.pause();
        player.seek(tl.time);
        return;
      }
    }
    const h = hit(x, y);
    if (h?.ghost) {
      store.set({ clipTab: 'suggested' });
      selectSuggestion(h.id);
      return;
    }
    if (h) {
      const ev = project.events.find((q) => q.id === h.id)!;
      store.set({ selectedEventId: h.id });
      drag.current = h.edge ? { kind: 'edge', id: h.id, edge: h.edge } : { kind: 'move', id: h.id, x0: x, start: ev.start, end: ev.end, time: ev.time, moved: false };
      return;
    }
    if (x >= LABEL_W) {
      drag.current = { kind: 'scrub' };
      player.pause();
      player.seek(tOf(x));
    }
  };

  const onMove = (e: React.PointerEvent) => {
    const { x, y } = local(e);
    const d = drag.current;
    if (!d) {
      const h = hit(x, y);
      setHoverId(h?.id ?? null);
      canvasRef.current!.style.cursor = h?.ghost ? 'pointer' : h?.edge ? 'ew-resize' : h ? 'grab' : x >= LABEL_W ? 'text' : 'default';
      return;
    }
    if (d.kind === 'scrub') player.seek(tOf(x));
    if (d.kind === 'edge') {
      const ev = project.events.find((q) => q.id === d.id);
      if (!ev) return;
      const t = Math.round(Math.max(0, Math.min(duration, tOf(x))) * 1000) / 1000;
      if (d.edge === 'start') updateEvent(d.id, { start: Math.min(t, ev.end - 0.2) }, 'edge' + d.id);
      else updateEvent(d.id, { end: Math.max(t, ev.start + 0.2) }, 'edge' + d.id);
      player.seek(t);
    }
    if (d.kind === 'move') {
      const dt = tOf(x) - tOf(d.x0);
      if (!d.moved && Math.abs(x - d.x0) < 4) return;
      d.moved = true;
      const shift = Math.max(-d.start, Math.min(duration - d.end, dt));
      const r = (n: number) => Math.round(n * 1000) / 1000;
      updateEvent(d.id, { start: r(d.start + shift), end: r(d.end + shift), time: r(d.time + shift) }, 'move' + d.id);
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'move' && !d.moved) selectEvent(d.id);
  };

  const zoom = (factor: number, at = time) => {
    const span = Math.max(4, Math.min(duration, (view.end - view.start) * factor));
    const k = (at - view.start) / (view.end - view.start);
    let start = at - span * k;
    start = Math.max(0, Math.min(duration - span, start));
    setView({ start, end: start + span });
  };

  const onWheel = (e: React.WheelEvent) => {
    const { x } = local(e);
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const span = view.end - view.start;
      const d = ((e.shiftKey ? e.deltaY : e.deltaX) / plotW) * span;
      const start = Math.max(0, Math.min(duration - span, view.start + d));
      setView({ start, end: start + span });
    } else {
      zoom(e.deltaY > 0 ? 1.18 : 1 / 1.18, x >= LABEL_W ? tOf(x) : time);
    }
  };

  return (
    <>
      <div className="tl-bar">
        <button className="icon-btn" onClick={() => zoom(1 / 1.6)} aria-label="Zoom in" title="Zoom in">
          <Plus />
        </button>
        <button className="icon-btn" onClick={() => zoom(1.6)} aria-label="Zoom out" title="Zoom out">
          <Minus />
        </button>
        <button className="icon-btn" onClick={() => setView({ start: 0, end: duration })} aria-label="Show whole match" title="Show whole match">
          <Fit />
        </button>
        <span>Scroll to zoom. Drag a clip to move it or its edges to trim. Home clips sit on top of each lane, away clips underneath.</span>
        <span className="spacer" />
      </div>
      <div className="tl-canvas" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerLeave={() => setHoverId(null)}
          onWheel={onWheel}
          aria-label="Timeline of tagged clips"
          role="img"
        />
      </div>
    </>
  );
}

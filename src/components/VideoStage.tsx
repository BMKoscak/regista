import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { addDrawing, clearTele, deleteDrawing, patchVideo, setDrawMode, setHold, teleAtFrame, updateDrawing } from '../lib/actions';
import { YouTubeVideo } from '../lib/youtube';
import { LinkForm } from './LinkForm';
import { DRAW_COLORS, hitDrawing, renderDrawings } from '../lib/draw';
import { player, usePlayerState, useTime } from '../lib/player';
import { store, Tool, useApp } from '../lib/store';
import { clockLabel, periodAt, timecode } from '../lib/time';
import { Drawing } from '../lib/types';
import * as I from './Icons';
import { deleteTracker, followFrom, playersOnFrame, renderPlayerMarks, renderTrackers, SeenPlayer, stopFollow, trackersAt, updateTracker } from '../lib/track';

const TOOLS: { id: Tool; label: string; icon: (p: object) => JSX.Element; hint: string }[] = [
  { id: 'select', label: 'Select and move', icon: I.Cursor, hint: 'Drag a drawing or its handles. Drag the middle of an arrow to bend it.' },
  { id: 'pass', label: 'Pass arrow', icon: I.Arrow, hint: 'Drag from the passer to the target.' },
  { id: 'run', label: 'Run arrow', icon: I.RunArrow, hint: 'Drag along the run. Dashed lines show movement without the ball.' },
  { id: 'spotlight', label: 'Spotlight', icon: I.Spot, hint: 'Click a player’s feet. Drag outwards to size the ring.' },
  { id: 'zone', label: 'Zone', icon: I.Zone, hint: 'Click the corners of the area. Press Enter or click the first point to finish.' },
  { id: 'line', label: 'Link players', icon: I.Link, hint: 'Click each player in the line. Press Enter to finish.' },
  { id: 'pen', label: 'Freehand', icon: I.Pen, hint: 'Draw freely.' },
  { id: 'text', label: 'Label', icon: I.Text, hint: 'Click where the label should start, type, then press Enter.' },
  { id: 'follow', label: 'Follow player', icon: I.Follow, hint: 'Click a player’s feet. Regista follows them to the end of the selected clip, or for 12 seconds.' },
];

type Pt = [number, number];
type Gesture =
  | { kind: 'create'; tool: Tool; pts: Pt[] }
  | { kind: 'move'; teleId: string; id: string; start: Pt; orig: Pt[] }
  | { kind: 'handle'; teleId: string; id: string; index: number }
  | null;

export function VideoStage({ onOpenVideo }: { onOpenVideo: () => void }) {
  const media = useApp((s) => s.media);
  const project = useApp((s) => s.project!);
  const drawMode = useApp((s) => s.drawMode);
  const tool = useApp((s) => s.tool);
  const color = useApp((s) => s.drawColor);
  const selectedDrawingId = useApp((s) => s.selectedDrawingId);
  const queueLen = usePlayerState().queue?.length ?? 0;
  const { holding, queueIdx } = usePlayerState();
  const time = useTime();
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const ytHostRef = useRef<HTMLDivElement>(null);
  const [ytState, setYtState] = useState<'loading' | 'ready' | string>('loading');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [rect, setRect] = useState({ x: 0, y: 0, w: 0, h: 0 });
  const gesture = useRef<Gesture>(null);
  const [draft, setDraft] = useState<Pt[] | null>(null);
  const [hover, setHover] = useState<Pt | null>(null);
  const [textAt, setTextAt] = useState<Pt | null>(null);
  const [holdAnim, setHoldAnim] = useState(1);
  const trackCanvasRef = useRef<HTMLCanvasElement>(null);
  const showPlayers = useApp((s) => s.showPlayers);
  const following = useApp((s) => s.following);
  const [seen, setSeen] = useState<SeenPlayer[] | null>(null);
  const { playing } = usePlayerState();

  // Find players on the frame being shown (paused, or a few times a second while playing).
  useEffect(() => {
    if (!showPlayers || media?.kind === 'youtube' || !videoRef.current) {
      setSeen(null);
      return;
    }
    const v = videoRef.current;
    let gone = false;
    let busy = false;
    let timer = 0;
    // One detection at a time; while playing, ask again as soon as the last answer is in.
    const look = async () => {
      if (busy || gone) return;
      busy = true;
      const found = await playersOnFrame(v, store.get().project!);
      busy = false;
      if (gone) return;
      if (found) setSeen(found);
      if (!v.paused) timer = window.setTimeout(look, 60);
    };
    // Wait for the seeked frame to be decoded before reading it.
    const onSeeked = () => look();
    v.addEventListener('seeked', onSeeked);
    look();
    return () => {
      gone = true;
      clearTimeout(timer);
      v.removeEventListener('seeked', onSeeked);
    };
  }, [showPlayers, playing, media, project.analysis]);

  // Followed players and player marks live on their own layer, repainted as the video moves.
  const liveTrackers = trackersAt(project, time);
  useEffect(() => {
    const c = trackCanvasRef.current;
    if (!c || !rect.w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = rect.w * dpr;
    c.height = rect.h * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.w, rect.h);
    if (seen) renderPlayerMarks(ctx, seen, rect.w, rect.h, project);
    renderTrackers(ctx, liveTrackers, time, rect.w, rect.h);
  }, [rect, time, seen, project.trackers]);

  // Attach the player and keep the previous position when coming back from another view.
  useEffect(() => {
    if (!media || media.kind === 'youtube') return;
    const v = videoRef.current;
    if (!v) return;
    const resumeAt = player.time;
    player.attach(v);
    const onMeta = () => {
      if (resumeAt > 0) v.currentTime = resumeAt;
    };
    v.addEventListener('loadedmetadata', onMeta, { once: true });
    return () => player.detach();
  }, [media]);

  // YouTube: build the embedded player, then attach it like a video element.
  const ytId = media?.kind === 'youtube' ? media.id : null;
  useEffect(() => {
    const host = ytHostRef.current;
    if (!ytId || !host) return;
    let yt: YouTubeVideo | null = null;
    let gone = false;
    setYtState('loading');
    const resumeAt = player.time;
    YouTubeVideo.create(host, ytId, resumeAt)
      .then((v) => {
        if (gone) return v.destroy();
        yt = v;
        player.attach(v);
        if (resumeAt > 0) v.currentTime = resumeAt;
        setYtState('ready');
        const p = store.get().project;
        const title = v.title;
        patchVideo({ duration: v.duration, name: title || 'YouTube video' }, p?.title === 'YouTube match' && title ? title : undefined);
      })
      .catch((e) => !gone && setYtState(e instanceof Error ? e.message : 'YouTube could not play this video.'));
    return () => {
      gone = true;
      player.detach();
      yt?.destroy();
      host.replaceChildren();
    };
  }, [ytId]);

  // Fit the overlay canvas to the letterboxed video rectangle.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const vw = project.video?.width || 16;
    const vh = project.video?.height || 9;
    const ro = new ResizeObserver(() => {
      const W = el.clientWidth;
      const H = el.clientHeight;
      const s = Math.min(W / vw, H / vh);
      const w = Math.round(vw * s);
      const h = Math.round(vh * s);
      setRect({ x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.video?.width, project.video?.height]);

  const tele = holding ?? teleAtFrame(project, time);

  // Animate drawings in when playback holds on them.
  useEffect(() => {
    if (!holding) {
      setHoldAnim(1);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const loop = () => {
      const k = Math.min(1, (performance.now() - t0) / 900);
      setHoldAnim(k);
      if (k < 1) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [holding]);

  // Paint the overlay.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !rect.w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = rect.w * dpr;
    c.height = rect.h * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.w, rect.h);
    const list: Drawing[] = tele ? [...tele.drawings] : [];
    if (draft && draft.length) {
      const pts = hover && (tool === 'zone' || tool === 'line') ? [...draft, hover] : draft;
      if (tool === 'spotlight') {
        const size = pts.length > 1 ? Math.max(0.008, Math.hypot((pts[1][0] - pts[0][0]) * rect.w, (pts[1][1] - pts[0][1]) * rect.h) / rect.w) : 0.022;
        list.push({ id: 'draft', kind: 'spotlight', pts: [pts[0]], size, color });
      } else if (tool !== 'select' && tool !== 'text' && tool !== 'follow') {
        list.push({ id: 'draft', kind: tool, pts, color });
      }
    }
    renderDrawings(ctx, list, rect.w, rect.h, { progress: holding ? holdAnim : 1, selectedId: drawMode ? selectedDrawingId : null });
  }, [rect, tele, draft, hover, tool, color, drawMode, selectedDrawingId, holding, holdAnim]);

  const norm = (e: React.PointerEvent | React.MouseEvent): Pt => {
    const b = canvasRef.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), Math.max(0, Math.min(1, (e.clientY - b.top) / b.height))];
  };

  const finishPoly = () => {
    if (!draft) return;
    const min = tool === 'zone' ? 3 : 2;
    if (draft.length >= min) addDrawing({ kind: tool as 'zone' | 'line', pts: draft, color });
    setDraft(null);
  };

  const onDown = (e: React.PointerEvent) => {
    if (!drawMode) return;
    const p = norm(e);
    // Keep focus where it is (the label box mounts during this event).
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    if (tool === 'select') {
      if (!tele) return store.set({ selectedDrawingId: null });
      const px = p[0] * rect.w;
      const py = p[1] * rect.h;
      for (let i = tele.drawings.length - 1; i >= 0; i--) {
        const d = tele.drawings[i];
        // Bend a straight arrow by grabbing its middle.
        if ((d.kind === 'pass' || d.kind === 'run') && d.pts.length === 2) {
          const mid: Pt = [(d.pts[0][0] + d.pts[1][0]) / 2, (d.pts[0][1] + d.pts[1][1]) / 2];
          if (Math.hypot((mid[0] - p[0]) * rect.w, (mid[1] - p[1]) * rect.h) < 12) {
            updateDrawing(tele.id, d.id, { pts: [d.pts[0], mid, d.pts[1]] }, 'drag' + d.id);
            store.set({ selectedDrawingId: d.id });
            gesture.current = { kind: 'handle', teleId: tele.id, id: d.id, index: 1 };
            return;
          }
        }
        const hit = hitDrawing(d, px, py, rect.w, rect.h);
        if (hit === null) continue;
        store.set({ selectedDrawingId: d.id });
        gesture.current = hit >= 0 ? { kind: 'handle', teleId: tele.id, id: d.id, index: hit } : { kind: 'move', teleId: tele.id, id: d.id, start: p, orig: d.pts };
        return;
      }
      store.set({ selectedDrawingId: null });
      return;
    }
    if (tool === 'text') {
      setTextAt(p);
      return;
    }
    if (tool === 'follow') {
      player.pause();
      followFrom(p, color);
      return;
    }
    if (tool === 'zone' || tool === 'line') {
      if (draft && tool === 'zone' && draft.length >= 3 && Math.hypot((draft[0][0] - p[0]) * rect.w, (draft[0][1] - p[1]) * rect.h) < 12) {
        finishPoly();
        return;
      }
      setDraft((d) => [...(d ?? []), p]);
      return;
    }
    gesture.current = { kind: 'create', tool, pts: [p] };
    setDraft([p]);
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drawMode) return;
    const p = norm(e);
    setHover(p);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'create') {
      if (g.tool === 'pen') {
        const last = g.pts[g.pts.length - 1];
        if (Math.hypot((last[0] - p[0]) * rect.w, (last[1] - p[1]) * rect.h) > 3) g.pts.push(p);
      } else {
        g.pts = [g.pts[0], p];
      }
      setDraft([...g.pts]);
    } else if (g.kind === 'move') {
      const dx = p[0] - g.start[0];
      const dy = p[1] - g.start[1];
      updateDrawing(g.teleId, g.id, { pts: g.orig.map(([x, y]) => [x + dx, y + dy] as Pt) }, 'drag' + g.id);
    } else if (g.kind === 'handle') {
      const d = tele?.drawings.find((x) => x.id === g.id);
      if (!d) return;
      if (d.kind === 'spotlight') {
        updateDrawing(g.teleId, g.id, { pts: [p] }, 'drag' + g.id);
      } else {
        const pts = d.pts.map((q, i) => (i === g.index ? p : q));
        updateDrawing(g.teleId, g.id, { pts }, 'drag' + g.id);
      }
    }
  };

  const onUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.kind !== 'create') return;
    const pts = g.pts;
    setDraft(null);
    const lenPx = pts.length > 1 ? Math.hypot((pts[pts.length - 1][0] - pts[0][0]) * rect.w, (pts[pts.length - 1][1] - pts[0][1]) * rect.h) : 0;
    if (g.tool === 'spotlight') {
      const size = lenPx > 6 ? Math.max(0.008, lenPx / rect.w) : 0.022;
      addDrawing({ kind: 'spotlight', pts: [pts[0]], size, color });
    } else if (g.tool === 'pen') {
      if (pts.length > 2) addDrawing({ kind: 'pen', pts, color });
    } else if (lenPx > 10) {
      addDrawing({ kind: g.tool as 'pass' | 'run', pts: [pts[0], pts[pts.length - 1]], color });
    }
  };

  useEffect(() => {
    if (!drawMode) {
      setDraft(null);
      setTextAt(null);
      return;
    }
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && draft) finishPoly();
      if (e.key === 'Escape' && draft) {
        e.stopPropagation();
        setDraft(null);
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  });

  const selected = tele?.drawings.find((d) => d.id === selectedDrawingId) ?? null;
  const fps = project.video?.fps ?? 25;
  const per = periodAt(time, project.periods);
  const clock = clockLabel(time, project.periods);

  return (
    <>
      <div ref={stageRef} className={`stage ${drawMode ? 'drawing' : ''} tool-${tool}`}>
        {media?.kind === 'youtube' ? (
          <>
            <div className="yt-host" ref={ytHostRef} />
            {/* Clicks land here, not in YouTube's frame, so keyboard shortcuts keep working. */}
            <div className="yt-shield" onClick={() => !drawMode && player.toggle()} />
            {ytState !== 'ready' && (
              <div className="stage-empty">
                <div>
                  <p>{ytState === 'loading' ? 'Loading the YouTube video…' : ytState}</p>
                  {ytState !== 'loading' && <LinkForm label="Try another link" />}
                </div>
              </div>
            )}
          </>
        ) : media ? (
          <video ref={videoRef} src={media.url} playsInline preload="auto" onClick={() => !drawMode && player.toggle()} />
        ) : (
          <div className="stage-empty">
            <div>
              <p>
                This project uses <strong>{project.video?.name ?? 'a match video'}</strong>. Open the same file to see your clips again.
              </p>
              <button className="btn btn-primary" onClick={onOpenVideo}>
                Open {project.video?.name ?? 'match video'}
              </button>
            </div>
          </div>
        )}
        <canvas ref={trackCanvasRef} className="overlay" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, pointerEvents: 'none' }} />
        <canvas
          ref={canvasRef}
          className="overlay"
          style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, pointerEvents: drawMode ? 'auto' : 'none' }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerLeave={() => setHover(null)}
          onDoubleClick={() => (tool === 'zone' || tool === 'line') && finishPoly()}
        />
        {following && (
          <div className="queue-badge">
            Following the player, {Math.round(following.fraction * 100)}%
            <button className="btn btn-sm" onClick={stopFollow}>
              Stop
            </button>
          </div>
        )}
        {holding && <div className="holding-badge">Holding on drawings for {holding.hold}s. Press Space to continue.</div>}
        {queueLen > 0 && (
          <div className="queue-badge">
            Playing clip {queueIdx + 1} of {queueLen}
            <button className="btn btn-sm" onClick={() => player.stopQueue()}>
              Stop playlist
            </button>
          </div>
        )}
        {drawMode && (
          <div className="drawbar" role="toolbar" aria-label="Drawing tools">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                className="icon-btn"
                data-tour={`tool-${t.id}`}
                aria-pressed={tool === t.id}
                aria-label={t.label}
                title={t.label}
                onClick={() => store.set({ tool: t.id })}
              >
                <t.icon />
              </button>
            ))}
            <span className="sep" />
            {DRAW_COLORS.map((c) => (
              <button
                key={c}
                className="swatch"
                style={{ background: c }}
                aria-pressed={(selected ? selected.color : color) === c}
                aria-label={`Colour ${c}`}
                onClick={() => {
                  store.set({ drawColor: c });
                  if (selected && tele) updateDrawing(tele.id, selected.id, { color: c });
                }}
              />
            ))}
            <span className="sep" />
            {tele && (
              <label className="hold" title="How long playback and exported reels pause on this frame">
                Hold
                <input
                  className="input"
                  type="number"
                  min={0.5}
                  max={20}
                  step={0.5}
                  value={tele.hold}
                  onChange={(e) => setHold(tele.id, Math.max(0.5, Math.min(20, Number(e.target.value) || 3)))}
                />
                s
              </label>
            )}
            {drawMode &&
              liveTrackers.map((tr) => (
                <span key={tr.id} className="tracker-chip" title="Name shown above the followed player">
                  <I.Follow style={{ color: tr.color }} />
                  <input
                    className="input"
                    value={tr.label}
                    placeholder="Name"
                    onChange={(e) => updateTracker(tr.id, { label: e.target.value })}
                    aria-label="Followed player name"
                  />
                  <button className="icon-btn" aria-label="Remove followed player" title="Remove followed player" onClick={() => deleteTracker(tr.id)}>
                    <I.Close />
                  </button>
                </span>
              ))}
            <button
              className="icon-btn"
              disabled={!selected}
              aria-label="Delete selected drawing"
              title="Delete selected drawing"
              onClick={() => tele && selected && deleteDrawing(tele.id, selected.id)}
            >
              <I.Trash />
            </button>
            <button className="btn btn-sm btn-ghost" disabled={!tele} onClick={() => tele && clearTele(tele.id)}>
              Clear frame
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => setDrawMode(false)}>
              Done
            </button>
          </div>
        )}
        {drawMode && !textAt && <div className="draw-hint">{TOOLS.find((t) => t.id === tool)?.hint}</div>}
        {textAt && (
          <form
            className="text-entry"
            style={{ left: rect.x + textAt[0] * rect.w, top: rect.y + textAt[1] * rect.h - 16 }}
            onSubmit={(e) => {
              e.preventDefault();
              const v = (new FormData(e.currentTarget).get('t') as string).trim();
              if (v) addDrawing({ kind: 'text', pts: [textAt], text: v, color });
              setTextAt(null);
            }}
          >
            <input
              className="input"
              name="t"
              ref={(el) => {
                if (!el || document.activeElement === el) return;
                el.focus();
                setTimeout(() => document.activeElement !== el && el.focus(), 0);
              }}
              placeholder="Label text, then Enter"
              onBlur={(e) => (e.currentTarget.value.trim() ? e.currentTarget.form?.requestSubmit() : setTextAt(null))}
              onKeyDown={(e) => e.key === 'Escape' && setTextAt(null)}
            />
          </form>
        )}
      </div>
      <Transport fps={fps} time={time} clock={clock} periodLabel={per?.label ?? null} disabled={!media} />
    </>
  );
}

function Transport({ fps, time, clock, periodLabel, disabled }: { fps: number; time: number; clock: string | null; periodLabel: string | null; disabled: boolean }) {
  const { playing, rate, holding } = usePlayerState();
  const pause = useApp((s) => s.pauseOnDrawings);
  const drawMode = useApp((s) => s.drawMode);
  const ref = useRef<HTMLDivElement>(null);
  const [idle, setIdle] = useState(false);

  // While the match plays, the controls step aside until the pointer moves.
  useEffect(() => {
    const wrap = ref.current?.parentElement;
    if (!wrap) return;
    let timer = 0;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), 2600);
    };
    wake();
    wrap.addEventListener('pointermove', wake);
    wrap.addEventListener('pointerdown', wake);
    return () => {
      window.clearTimeout(timer);
      wrap.removeEventListener('pointermove', wake);
      wrap.removeEventListener('pointerdown', wake);
    };
  }, []);
  const hidden = idle && playing && !drawMode && !ref.current?.matches(':hover, :focus-within');
  useEffect(() => {
    ref.current?.parentElement?.classList.toggle('idle', hidden);
  }, [hidden]);

  return (
    <div className={`transport ${hidden ? 'hidden' : ''}`} ref={ref}>
      <Scrubber disabled={disabled} time={time} />
      <div className="transport-row">
        <button
          className="icon-btn play"
          data-tour="play"
          onClick={() => player.toggle()}
          disabled={disabled}
          aria-label={playing || holding ? 'Pause' : 'Play'}
          title="Play or pause (Space)"
        >
          {playing ? <I.Pause /> : <I.Play />}
        </button>
        <button className="icon-btn" onClick={() => player.step(-1)} disabled={disabled} aria-label="Previous frame" title="Previous frame (←)">
          <I.StepBack />
        </button>
        <button className="icon-btn" onClick={() => player.step(1)} disabled={disabled} aria-label="Next frame" title="Next frame (→)">
          <I.StepFwd />
        </button>
        <span className="tc" aria-label="Video time">
          {timecode(time, fps)}
        </span>
        <button className="clock" onClick={() => store.set({ dialog: 'clock' })} title="Set kick-off times for the match clock">
          {clock ? (
            <>
              <b>{clock}</b> <span>{periodLabel}</span>
            </>
          ) : (
            <>
              <I.Clock /> <span>Set kick-off</span>
            </>
          )}
        </button>
        <span className="spacer" />
        <PlayersToggle disabled={disabled} />
        <button
          className="icon-btn hold-toggle"
          aria-pressed={pause}
          onClick={() => store.set({ pauseOnDrawings: !pause })}
          aria-label="Stop on drawings"
          title={pause ? 'Playback stops on frames with drawings. Click to play straight through.' : 'Playback runs straight through drawings. Click to stop on them.'}
        >
          <I.Hold />
        </button>
        <select className="select rate" value={rate} onChange={(e) => player.setRate(Number(e.target.value))} aria-label="Playback speed" title="Playback speed ([ and ])">
          {[0.25, 0.5, 1, 1.5, 2, 4].map((r) => (
            <option key={r} value={r}>
              {r}×
            </option>
          ))}
        </select>
        <button className="btn draw-btn" data-tour="draw" aria-pressed={drawMode} onClick={() => setDrawMode(!drawMode)} disabled={disabled}>
          <I.Pen /> <span>{drawMode ? 'Drawing' : 'Draw on frame'}</span>
        </button>
      </div>
    </div>
  );
}

/** The whole video at a glance: tagged clips as ticks, drag to scrub. */
function Scrubber({ disabled, time }: { disabled: boolean; time: number }) {
  const project = useApp((s) => s.project!);
  const duration = project.video?.duration || player.duration || 0;
  const [hoverX, setHoverX] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const at = (clientX: number) => {
    const b = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - b.left) / b.width));
  };
  const seek = (clientX: number) => duration && player.seek(at(clientX) * duration);
  const frac = duration ? Math.min(1, time / duration) : 0;
  const hoverT = hoverX !== null ? hoverX * duration : null;
  return (
    <div
      ref={barRef}
      className={`scrub ${disabled || !duration ? 'off' : ''}`}
      role="slider"
      aria-label="Position in the video"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(time)}
      tabIndex={-1}
      onPointerDown={(e) => {
        if (disabled || !duration) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        player.pause();
        seek(e.clientX);
      }}
      onPointerMove={(e) => {
        setHoverX(at(e.clientX));
        if (dragging.current) seek(e.clientX);
      }}
      onPointerUp={() => (dragging.current = false)}
      onPointerLeave={() => !dragging.current && setHoverX(null)}
    >
      <div className="scrub-track">
        <i className="scrub-fill" style={{ width: `${frac * 100}%` }} />
        {duration > 0 &&
          project.events.map((e) => (
            <i key={e.id} className="scrub-tick" style={{ left: `${(e.time / duration) * 100}%`, background: project.teams[e.team].color }} />
          ))}
        {duration > 0 && project.periods.map((p) => <i key={p.id} className="scrub-period" style={{ left: `${(p.videoTime / duration) * 100}%` }} />)}
      </div>
      <i className="scrub-head" style={{ left: `${frac * 100}%` }} />
      {hoverT !== null && duration > 0 && (
        <span className="scrub-tip" style={{ left: `${hoverX! * 100}%` }}>
          {clockLabel(hoverT, project.periods) ?? timecode(hoverT)}
        </span>
      )}
    </div>
  );
}

function PlayersToggle({ disabled }: { disabled: boolean }) {
  const on = useApp((s) => s.showPlayers);
  const yt = useApp((s) => s.media?.kind === 'youtube');
  const locked = useApp((s) => s.media?.kind === 'url' && !s.media.readable);
  const off = disabled || yt || locked;
  return (
    <button
      className="icon-btn"
      aria-pressed={on && !off}
      disabled={off}
      onClick={() => store.set({ showPlayers: !on })}
      aria-label="Show players"
      title={off ? 'Player detection needs a video file' : 'Mark the players Regista can see, coloured by team'}
    >
      <I.Players />
    </button>
  );
}

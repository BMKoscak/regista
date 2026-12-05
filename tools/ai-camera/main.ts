// Shows the AI camera at work: the wide shot with the camera's crops drawn on it, next to what each
// shape of reel gets. Open /tools/ai-camera/ on the dev server; ?t=20 starts there, ?video= and ?json=
// point it at another video and a project or demo file that holds a scan.
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import { CameraTrack, cropAt, maxZoom } from '../../src/lib/camera';

const W = 1150;
const H = 820;
const q = new URLSearchParams(location.search);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const video = document.getElementById('v') as HTMLVideoElement;
canvas.width = W;
canvas.height = H;
const ctx = canvas.getContext('2d')!;

declare global {
  interface Window {
    __ready: boolean;
  }
}

async function main() {
  const meta = await fetch(q.get('json') ?? '/demo/demo-wide.json').then((r) => r.json());
  const track: CameraTrack | null = meta.analysis?.follow ?? null;
  video.src = q.get('video') ?? '/demo/demo-wide.mp4';
  await new Promise((r) => video.addEventListener('loadeddata', r, { once: true }));
  await document.fonts.load('600 16px Barlow');
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  const aspect = srcW / srcH;
  const zmax = maxZoom(srcH);

  // Layout: the wide shot over the AI camera on the left, the vertical reel full height on the right.
  const pad = 24;
  const top = 40;
  const colW = 640;
  const src = { x: pad, y: top, w: colW, h: colW / aspect };
  const land = { x: pad, y: src.y + src.h + 44, w: colW, h: colW / aspect };
  const vertH = land.y + land.h - top;
  const vert = { x: pad + colW + 32, y: top, w: (vertH * 9) / 16, h: vertH };

  const label = (text: string, x: number, y: number, lime = false) => {
    ctx.font = '600 15px Barlow';
    ctx.fillStyle = lime ? '#c8f240' : '#aab4ae';
    ctx.fillText(text, x, y);
  };

  const draw = () => {
    const t = video.currentTime;
    ctx.fillStyle = '#0b0d0c';
    ctx.fillRect(0, 0, W, H);
    label('Wide shot from one camera on the stand', src.x, top - 16);
    label('AI camera', land.x, land.y - 16, true);
    label('Vertical, for phones', vert.x, vert.y - 16, true);
    ctx.drawImage(video, src.x, src.y, src.w, src.h);
    const L = cropAt(track, t, 'landscape', aspect, zmax);
    const V = cropAt(track, t, 'vertical', aspect, zmax);
    ctx.drawImage(video, L.x * srcW, L.y * srcH, L.w * srcW, L.h * srcH, land.x, land.y, land.w, land.h);
    ctx.drawImage(video, V.x * srcW, V.y * srcH, V.w * srcW, V.h * srcH, vert.x, vert.y, vert.w, vert.h);
    // Dim what the AI camera leaves out, then outline both crops on the wide shot.
    ctx.save();
    ctx.beginPath();
    ctx.rect(src.x, src.y, src.w, src.h);
    ctx.rect(src.x + L.x * src.w, src.y + L.y * src.h, L.w * src.w, L.h * src.h);
    ctx.fillStyle = 'rgba(11,13,12,0.45)';
    ctx.fill('evenodd');
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#c8f240';
    ctx.strokeRect(src.x + L.x * src.w, src.y + L.y * src.h, L.w * src.w, L.h * src.h);
    ctx.setLineDash([7, 6]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(238,242,239,0.85)';
    ctx.strokeRect(src.x + V.x * src.w, src.y + V.y * src.h, V.w * src.w, V.h * src.h);
    ctx.restore();
    for (const r of [land, vert]) {
      ctx.strokeStyle = 'rgba(238,242,239,0.12)';
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1);
    }
    video.requestVideoFrameCallback(draw);
  };
  video.currentTime = Number(q.get('t') ?? 0);
  await new Promise((r) => video.addEventListener('seeked', r, { once: true }));
  video.requestVideoFrameCallback(draw);
  draw();
  window.__ready = true;
  if (!q.has('paused')) await video.play();
}

main();

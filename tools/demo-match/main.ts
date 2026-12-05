// Demo-match render page. Open with ?t=12 to preview one frame, or ?render=1 to render everything.
import '@fontsource/barlow/500.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output } from 'mediabunny';
import { Sim, Vec } from './sim';
import { buildScript, TEAMS } from './script';
import { Camera, project, renderFrame, WIDE } from './render';
import { synthAudio, toWav } from './audio';

const q = new URLSearchParams(location.search);
// ?wide=1 films the same match from one fixed tripod, in 1080p like a club camera or phone.
WIDE.on = q.has('wide');
const W = WIDE.on ? 1920 : 1280;
const H = WIDE.on ? 1080 : 720;
const FPS = 25;
const NAME = WIDE.on ? 'demo-wide' : 'demo';

declare global {
  interface Window {
    __status: string;
    __done: boolean;
  }
}

const canvas = document.getElementById('c') as HTMLCanvasElement;
canvas.width = W;
canvas.height = H;
const ctx = canvas.getContext('2d')!;

async function fonts() {
  await Promise.all([
    document.fonts.load('500 20px Barlow'),
    document.fonts.load('500 20px "Barlow Condensed"'),
    document.fonts.load('600 20px "Barlow Condensed"'),
    document.fonts.load('700 20px "Barlow Condensed"'),
  ]);
}

function dryRun() {
  const sim = new Sim(buildScript());
  while (!sim.finished && sim.t < 400) sim.update(1 / 100);
  return sim;
}

let did = 0;
const id = () => `d${++did}`;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const pt = (q: { x: number; y: number }): [number, number] => [r4(q.x), r4(q.y)];

function telestrations(marks: { t: number; kind: string }[]) {
  const out = [];
  for (const m of marks) {
    const sim = new Sim(buildScript());
    // Freeze one frame after the mark so positions match the exported frame.
    const t = Math.round(m.t * FPS) / FPS;
    sim.runTo(t);
    ctx.clearRect(0, 0, W, H);
    const cam = renderFrame(ctx, sim, W, H);
    const P = (v: Vec) => pt(project(cam, v));
    if (m.kind === 'cross') {
      const h7 = sim.p('H7').pos;
      const h9 = sim.p('H9').pos;
      const a5 = sim.p('A5').pos;
      const a4 = sim.p('A4').pos;
      const spot = { x: 40.6, y: 0.4 };
      const mid = { x: (h7.x + spot.x) / 2 + 2, y: (h7.y + spot.y) / 2 - 4 };
      out.push({
        id: id(), time: r4(t), hold: 3.5,
        drawings: [
          { id: id(), kind: 'zone', pts: [P({ x: a5.x + 1, y: a5.y }), P({ x: a4.x + 1, y: a4.y }), P({ x: 47, y: a4.y }), P({ x: 47, y: a5.y })], color: '#FF5C26' },
          { id: id(), kind: 'spotlight', pts: [P(h9)], size: 0.022, color: '#C6F432' },
          { id: id(), kind: 'run', pts: [P(h9), P(spot)], color: '#C6F432' },
          { id: id(), kind: 'pass', pts: [P(h7), P(mid), P(spot)], color: '#FF5C26' },
          { id: id(), kind: 'text', pts: [P({ x: 46, y: 9 })], text: 'Attack the gap behind the centre-backs', color: '#E9EFEA' },
        ],
      });
    }
    if (m.kind === 'press') {
      const a9 = sim.p('A9').pos;
      const a8 = sim.p('A8').pos;
      const h4 = sim.p('H4').pos;
      const h6 = sim.p('H6').pos;
      const lane = { x: (h4.x + h6.x) / 2, y: (h4.y + h6.y) / 2 };
      out.push({
        id: id(), time: r4(t), hold: 3,
        drawings: [
          { id: id(), kind: 'spotlight', pts: [P(a9)], size: 0.018, color: '#FFD23F' },
          { id: id(), kind: 'spotlight', pts: [P(a8)], size: 0.018, color: '#FFD23F' },
          { id: id(), kind: 'pass', pts: [P(h4), P({ x: (h4.x + lane.x) / 2, y: (h4.y + lane.y) / 2 + 1.5 }), P(h6)], color: '#FF5C26' },
          { id: id(), kind: 'run', pts: [P(a8), P(lane)], color: '#FFD23F' },
          { id: id(), kind: 'text', pts: [P({ x: h6.x - 4, y: h6.y + 9 })], text: 'Northgate leave the pass into midfield open, then jump it', color: '#E9EFEA' },
        ],
      });
    }
  }
  return out;
}

function download(name: string, data: BlobPart, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
}

async function renderAll() {
  await fonts();
  const dry = dryRun();
  const duration = Math.ceil((dry.t + 0.6) * FPS) / FPS;
  const frames = Math.round(duration * FPS);
  window.__status = `dry run: ${duration.toFixed(2)}s, ${dry.events.length} events`;
  console.log(window.__status);

  const meta = {
    generatedBy: 'tools/demo-match',
    fps: FPS,
    width: W,
    height: H,
    duration,
    teams: {
      home: { name: 'Riverside', short: TEAMS.home.short, color: TEAMS.home.shirt, players: dry.players.filter((p) => p.team === 'home').map((p) => ({ number: p.num, name: p.name, id: p.id })) },
      away: { name: 'Northgate', short: TEAMS.away.short, color: TEAMS.away.shirt, players: dry.players.filter((p) => p.team === 'away').map((p) => ({ number: p.num, name: p.name, id: p.id })) },
    },
    periods: dry.periods,
    events: dry.events.map((e) => ({ ...e, t: r4(e.t) })),
    telestrations: telestrations(dry.marks),
    finalScore: dry.score,
  };

  // Where the ball and every player really are, five times a second, for checking the AI camera.
  const truth: { t: number; ball: [number, number]; players: [number, number][] }[] = [];
  {
    const s = new Sim(buildScript());
    for (let t = 0; t < duration; t += 0.2) {
      s.runTo(Math.round(t * 100) / 100);
      const cam = new Camera(W, H, s);
      truth.push({ t: r4(t), ball: pt(project(cam, s.ball.pos)), players: s.players.map((p) => pt(project(cam, p.pos))) });
    }
  }

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: 12e6, keyFrameInterval: 1 });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();
  const sim = new Sim(buildScript());
  for (let k = 0; k < frames; k++) {
    sim.runTo(k / FPS);
    renderFrame(ctx, sim, W, H);
    await source.add(k / FPS, 1 / FPS);
    if (k % 50 === 0) {
      window.__status = `frame ${k}/${frames}`;
      console.log(window.__status);
    }
  }
  await output.finalize();
  const video = (output.target as BufferTarget).buffer!;
  window.__status = 'audio';
  const audio = toWav(synthAudio(duration, dry.cues), 48000);
  download(`${NAME}-video.mp4`, video, 'video/mp4');
  download(`${NAME}-audio.wav`, audio, 'audio/wav');
  download(`${NAME === 'demo' ? 'demo-match' : NAME}.json`, JSON.stringify(meta, null, 2), 'application/json');
  download(`${NAME}-truth.json`, JSON.stringify(truth), 'application/json');
  window.__status = 'done';
  window.__done = true;
}

async function preview(t: number) {
  await fonts();
  const sim = new Sim(buildScript());
  sim.runTo(t);
  renderFrame(ctx, sim, W, H);
  window.__status = `preview ${t}`;
  window.__done = true;
}

window.__done = false;
if (q.has('render')) renderAll().catch((e) => { window.__status = 'error: ' + e; console.error(e); });
else preview(Number(q.get('t') ?? 3)).catch((e) => { window.__status = 'error: ' + e; console.error(e); });

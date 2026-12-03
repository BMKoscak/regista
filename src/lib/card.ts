// A portrait match card (1080 × 1350) for sharing the match sheet on social media or in a team chat.
import { markColor } from './color';
import { countsByTag, flowBuckets, goals } from './stats';
import { Project, MatchEvent } from './types';

const NIGHT = '#0A0D0C';
const TUNNEL = '#121715';
const CHALK = '#222A27';
const FLOOD = '#E9EFEA';
const FLOOD2 = '#C3CCC6';
const MIST = '#8A968F';
const BIB = '#C6F432';

export async function matchCard(p: Project, events: MatchEvent[], periodLabel: string): Promise<Blob> {
  await Promise.all(['700 60px "Barlow Condensed"', '600 30px "Barlow Condensed"', '500 24px Barlow'].map((f) => document.fonts.load(f)));
  const W = 1080;
  const H = 1350;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = NIGHT;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(233,239,234,0.07)';
  ctx.lineWidth = 3;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  const home = p.teams.home;
  const away = p.teams.away;
  const hc = markColor(home.color);
  const ac = markColor(away.color);
  const g = goals(p, events);

  // Header: teams and score.
  ctx.textBaseline = 'alphabetic';
  ctx.font = '700 64px "Barlow Condensed"';
  ctx.fillStyle = FLOOD;
  ctx.textAlign = 'left';
  ctx.fillText(home.name, 120, 190, 330);
  ctx.textAlign = 'right';
  ctx.fillText(away.name, W - 120, 190, 330);
  ctx.fillStyle = home.color;
  ctx.fillRect(90, 140, 10, 58);
  ctx.fillStyle = away.color;
  ctx.fillRect(W - 100, 140, 10, 58);
  ctx.textAlign = 'center';
  if (g) {
    ctx.fillStyle = BIB;
    ctx.fillRect(W / 2 - 88, 122, 176, 90);
    ctx.fillStyle = NIGHT;
    ctx.font = '700 80px "Barlow Condensed"';
    ctx.fillText(`${g.home}–${g.away}`, W / 2, 196);
  } else {
    ctx.fillStyle = MIST;
    ctx.font = '600 44px "Barlow Condensed"';
    ctx.fillText('v', W / 2, 186);
  }
  ctx.font = '500 26px Barlow';
  ctx.fillStyle = MIST;
  const date = p.date ? new Date(p.date + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  ctx.fillText([date, periodLabel].filter(Boolean).join(', '), W / 2, 262);

  // Team comparison.
  const rows = countsByTag(p, events).filter((r) => r.home + r.away > 0 && r.tag.id !== g?.tagId).slice(0, 9);
  const rowH = 56;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.home, r.away)));
  let y = 340;
  ctx.font = '600 34px "Barlow Condensed"';
  ctx.textAlign = 'left';
  ctx.fillStyle = FLOOD;
  ctx.fillText('Team comparison', 90, y);
  y += 40;
  const barMax = 300;
  for (const r of rows) {
    y += rowH;
    ctx.strokeStyle = CHALK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(90, y - 42);
    ctx.lineTo(W - 90, y - 42);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = '500 24px Barlow';
    ctx.fillStyle = FLOOD2;
    ctx.fillText(r.tag.name, W / 2, y - 8);
    ctx.font = '600 34px "Barlow Condensed"';
    ctx.fillStyle = FLOOD;
    ctx.textAlign = 'left';
    ctx.fillText(String(r.home), 90, y - 4);
    ctx.textAlign = 'right';
    ctx.fillText(String(r.away), W - 90, y - 4);
    const hw = (r.home / max) * barMax;
    const aw = (r.away / max) * barMax;
    // Bars grow outwards from the centre labels; rounded at the data end only.
    ctx.fillStyle = hc;
    if (hw > 0) {
      ctx.beginPath();
      ctx.roundRect(W / 2 - 100 - hw, y - 24, hw, 14, [4, 0, 0, 4]);
      ctx.fill();
    }
    ctx.fillStyle = ac;
    if (aw > 0) {
      ctx.beginPath();
      ctx.roundRect(W / 2 + 100, y - 24, aw, 14, [0, 4, 4, 0]);
      ctx.fill();
    }
  }

  // Match flow: tagged events per five minutes, home above the line, away below.
  y += 76;
  ctx.textAlign = 'left';
  ctx.font = '600 34px "Barlow Condensed"';
  ctx.fillStyle = FLOOD;
  ctx.fillText('Match flow', 90, y);
  ctx.font = '500 22px Barlow';
  ctx.fillStyle = MIST;
  ctx.fillText('Tagged events per five minutes', 90, y + 32);
  const { buckets } = flowBuckets(p, events, 5);
  const fx0 = 90;
  const fw = W - 180;
  const mid = y + 140;
  const fmax = Math.max(1, ...buckets.map((b) => Math.max(b.home, b.away)));
  const bw = buckets.length ? Math.min(24, fw / buckets.length - 4) : 0;
  ctx.fillStyle = TUNNEL;
  ctx.fillRect(fx0, mid - 1, fw, 2);
  buckets.forEach((b, i) => {
    const x = fx0 + (i + 0.5) * (fw / buckets.length) - bw / 2;
    const hh = (b.home / fmax) * 76;
    const ah = (b.away / fmax) * 76;
    ctx.fillStyle = hc;
    if (hh) {
      ctx.beginPath();
      ctx.roundRect(x, mid - 2 - hh, bw, hh, [4, 4, 0, 0]);
      ctx.fill();
    }
    ctx.fillStyle = ac;
    if (ah) {
      ctx.beginPath();
      ctx.roundRect(x, mid + 2, bw, ah, [0, 0, 4, 4]);
      ctx.fill();
    }
  });
  if (buckets.length) {
    ctx.font = '500 20px Barlow';
    ctx.fillStyle = MIST;
    ctx.textAlign = 'left';
    ctx.fillText(`${buckets[0].from}'`, fx0, mid + 108);
    ctx.textAlign = 'right';
    ctx.fillText(`${buckets[buckets.length - 1].from + 5}'`, fx0 + fw, mid + 108);
  }

  // Footer.
  ctx.textAlign = 'left';
  ctx.font = '700 34px "Barlow Condensed"';
  ctx.fillStyle = FLOOD;
  ctx.fillText('regista', 90, H - 84);
  ctx.font = '500 22px Barlow';
  ctx.fillStyle = MIST;
  ctx.textAlign = 'right';
  ctx.fillText('Made with Regista, free football video analysis', W - 90, H - 86);

  return new Promise((resolve) => c.toBlob((b) => resolve(b!), 'image/png'));
}

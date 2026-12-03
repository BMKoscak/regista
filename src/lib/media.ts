export interface Probe {
  duration: number;
  fps: number;
  width: number;
  height: number;
}

const COMMON_RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 100, 120];

function snapRate(r: number) {
  if (!Number.isFinite(r) || r <= 0) return 25;
  const best = COMMON_RATES.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a));
  return Math.abs(best - r) < 0.6 ? best : Math.round(r * 100) / 100;
}

/** Read duration, frame rate and size with Mediabunny (loaded on demand to keep the first page light). */
async function probeSource(src: Blob | string): Promise<Probe> {
  const { ALL_FORMATS, BlobSource, Input, UrlSource } = await import('mediabunny');
  const input = new Input({ source: typeof src === 'string' ? new UrlSource(src) : new BlobSource(src), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('No video track');
    const [duration, width, height, stats] = await Promise.all([
      input.computeDuration(),
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      track.computePacketStats(150),
    ]);
    return { duration, width, height, fps: snapRate(stats.averagePacketRate) };
  } finally {
    input.dispose();
  }
}

/** The browser's own metadata: works for any file or link it can play, but knows nothing about frame rate. */
function elementProbe(url: string): Promise<Probe> {
  const v = document.createElement('video');
  v.preload = 'metadata';
  v.muted = true;
  v.src = url;
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('timeout')), 20000);
    v.onloadedmetadata = () => {
      window.clearTimeout(t);
      resolve({ duration: v.duration, width: v.videoWidth || 1280, height: v.videoHeight || 720, fps: 25 });
      v.removeAttribute('src');
      v.load();
    };
    v.onerror = () => {
      window.clearTimeout(t);
      reject(new Error('unplayable'));
    };
  });
}

export async function probe(blob: Blob, url: string): Promise<Probe> {
  try {
    return await probeSource(blob);
  } catch {
    try {
      return await elementProbe(url);
    } catch {
      throw new Error('This browser cannot open that video file. Try an MP4 (H.264) or WebM file.');
    }
  }
}

/**
 * Probe a direct video link. `readable` is true when the server lets the page read the file
 * (needed for reel export). Links that only play in a <video> element still work for tagging.
 */
export async function probeLink(url: string): Promise<Probe & { readable: boolean }> {
  try {
    return { ...(await probeSource(url)), readable: true };
  } catch {
    try {
      return { ...(await elementProbe(url)), readable: false };
    } catch {
      throw new Error('That link did not open as a video. Use a link that plays the video file itself when opened in a new tab.');
    }
  }
}

/** Turn share links into direct file links where the host allows it. */
export function directLink(input: string): string {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return input.trim();
  }
  if (u.hostname.endsWith('dropbox.com')) {
    u.searchParams.delete('dl');
    u.searchParams.set('raw', '1');
  }
  return u.toString();
}

export const isVideoFile = (f: File) => f.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv)$/i.test(f.name);

export function linkName(url: string) {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '');
    return last || u.hostname;
  } catch {
    return url;
  }
}

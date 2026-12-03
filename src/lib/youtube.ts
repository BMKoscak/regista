// YouTube support. The IFrame player is wrapped so it behaves like the parts of <video> that Regista uses.
// YouTube does not let pages read video frames, so YouTube projects can tag and draw but not cut reels.

export interface VideoLike extends EventTarget {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly seeking: boolean;
  playbackRate: number;
  play(): Promise<void>;
  pause(): void;
}

/** Pull the video id out of the YouTube URL shapes people paste. */
export function youtubeId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return null; // a bare id is too ambiguous to guess
  let u: URL;
  try {
    u = new URL(s.startsWith('http') ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
  const ok = (id: string | null | undefined) => (id && /^[\w-]{11}$/.test(id) ? id : null);
  if (host === 'youtu.be') return ok(u.pathname.split('/')[1]);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') return ok(u.searchParams.get('v'));
    const m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})/);
    if (m) return ok(m[1]);
  }
  return null;
}

/** Start time in seconds from a YouTube link (?t=90, ?t=1m30s, &start=90). */
export function youtubeStart(input: string): number {
  try {
    const u = new URL(input.trim());
    const t = u.searchParams.get('t') ?? u.searchParams.get('start');
    if (!t) return 0;
    if (/^\d+$/.test(t)) return Number(t);
    const m = t.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/);
    return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
  } catch {
    return 0;
  }
}

export const youtubeLink = (id: string, seconds: number) => `https://youtu.be/${id}?t=${Math.max(0, Math.floor(seconds))}`;

let api: Promise<void> | null = null;
function loadApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (api) return api;
  api = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      api = null;
      reject(new Error('YouTube could not be reached. Check your connection or any content blocker.'));
    };
    document.head.appendChild(s);
  });
  return api;
}

const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export class YouTubeVideo extends EventTarget implements VideoLike {
  private yt!: YT.Player;
  private _paused = true;
  private seekUntil = 0;
  private seekTimer = 0;
  private _rate = 1;

  static async create(host: HTMLElement, id: string, start = 0): Promise<YouTubeVideo> {
    await loadApi();
    const v = new YouTubeVideo();
    await new Promise<void>((resolve, reject) => {
      const el = document.createElement('div');
      host.appendChild(el);
      const timeout = window.setTimeout(() => reject(new Error('The YouTube video did not load. It may be private or blocked from embedding.')), 20000);
      v.yt = new window.YT!.Player(el, {
        videoId: id,
        host: 'https://www.youtube-nocookie.com',
        width: '100%',
        height: '100%',
        playerVars: { controls: 0, disablekb: 1, rel: 0, modestbranding: 1, playsinline: 1, iv_load_policy: 3, fs: 0, start: Math.floor(start), origin: location.origin },
        events: {
          onReady: () => {
            window.clearTimeout(timeout);
            v.dispatchEvent(new Event('loadedmetadata'));
            resolve();
          },
          onStateChange: (e) => {
            const playing = e.data === 1 || e.data === 3;
            if (playing === !v._paused) return;
            v._paused = !playing;
            v.dispatchEvent(new Event(playing ? 'play' : 'pause'));
          },
          onError: (e) => {
            window.clearTimeout(timeout);
            const msg =
              e.data === 101 || e.data === 150
                ? 'The owner of this YouTube video does not allow it to be played on other sites.'
                : e.data === 100
                  ? 'That YouTube video was removed or is private.'
                  : 'YouTube could not play this video.';
            reject(new Error(msg));
          },
        },
      });
    });
    return v;
  }

  get currentTime() {
    return this.yt?.getCurrentTime?.() ?? 0;
  }
  set currentTime(t: number) {
    this.yt.seekTo(t, true);
    this.seekUntil = performance.now() + 300;
    window.clearTimeout(this.seekTimer);
    this.seekTimer = window.setTimeout(() => this.dispatchEvent(new Event('seeked')), 320);
  }
  get duration() {
    return this.yt?.getDuration?.() ?? 0;
  }
  get paused() {
    return this._paused;
  }
  get seeking() {
    return performance.now() < this.seekUntil;
  }
  get playbackRate() {
    return this._rate;
  }
  set playbackRate(r: number) {
    // YouTube allows 0.25 to 2.
    this._rate = RATES.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a));
    this.yt?.setPlaybackRate?.(this._rate);
  }
  get title(): string {
    return this.yt?.getVideoData?.().title ?? '';
  }
  play() {
    this.yt.playVideo();
    return Promise.resolve();
  }
  pause() {
    this.yt.pauseVideo();
  }
  destroy() {
    window.clearTimeout(this.seekTimer);
    try {
      this.yt.destroy();
    } catch {
      /* already gone */
    }
  }
}

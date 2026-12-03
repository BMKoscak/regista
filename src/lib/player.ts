// Thin controller around the <video> element: frame stepping, playlists, holding on drawings.
import { useSyncExternalStore } from 'react';
import { store } from './store';
import { Telestration } from './types';
import type { VideoLike } from './youtube';

export interface QueueItem {
  id: string;
  start: number;
  end: number;
}

type L = () => void;

class Player {
  video: VideoLike | null = null;
  time = 0;
  playing = false;
  rate = 1;
  queue: QueueItem[] | null = null;
  queueIdx = 0;
  /** Telestration currently being held on screen during playback. */
  holding: Telestration | null = null;
  private holdTimer = 0;
  private timeL = new Set<L>();
  private stateL = new Set<L>();
  private raf = 0;
  private lastTime = 0;
  private stateVersion = 0;

  attach(v: VideoLike) {
    this.video = v;
    v.playbackRate = this.rate;
    const onState = () => {
      this.playing = !v.paused;
      this.emitState();
    };
    v.addEventListener('play', onState);
    v.addEventListener('pause', onState);
    v.addEventListener('seeked', () => this.tick(true));
    v.addEventListener('loadedmetadata', () => this.tick(true));
    cancelAnimationFrame(this.raf);
    const loop = () => {
      this.tick(false);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  detach() {
    cancelAnimationFrame(this.raf);
    this.video = null;
    this.queue = null;
    this.clearHold();
  }

  get fps() {
    return store.get().project?.video?.fps ?? 25;
  }

  get duration() {
    return this.video?.duration || store.get().project?.video?.duration || 0;
  }

  private tick(force: boolean) {
    const v = this.video;
    if (!v) return;
    const t = v.currentTime;
    if (this.playing && !v.seeking) {
      // Playlist: jump to the next clip when the current one ends.
      if (this.queue) {
        const item = this.queue[this.queueIdx];
        if (item && t >= item.end) {
          this.queueIdx++;
          const next = this.queue[this.queueIdx];
          if (next) {
            v.currentTime = next.start;
            store.set({ selectedEventId: next.id });
          } else {
            this.stopQueue();
            v.pause();
          }
        }
      }
      // Hold on drawings while presenting.
      if (store.get().pauseOnDrawings && !this.holding) {
        const teles = store.get().project?.telestrations ?? [];
        const hit = teles.find((x) => x.drawings.length && x.time > this.lastTime && x.time <= t && t - this.lastTime < 0.5);
        if (hit) this.hold(hit);
      }
    }
    if (force || t !== this.time) {
      this.time = t;
      this.timeL.forEach((l) => l());
    }
    this.lastTime = t;
  }

  private hold(tl: Telestration) {
    const v = this.video!;
    v.pause();
    v.currentTime = tl.time;
    this.holding = tl;
    this.emitState();
    window.clearTimeout(this.holdTimer);
    this.holdTimer = window.setTimeout(() => {
      if (this.holding?.id !== tl.id) return;
      this.holding = null;
      this.lastTime = tl.time + 0.001;
      this.emitState();
      v.play().catch(() => undefined);
    }, tl.hold * 1000);
  }

  clearHold() {
    window.clearTimeout(this.holdTimer);
    if (this.holding) {
      this.holding = null;
      this.emitState();
    }
  }

  private emitState() {
    this.stateVersion++;
    this.stateL.forEach((l) => l());
  }

  play() {
    this.clearHold();
    this.video?.play().catch(() => undefined);
  }
  pause() {
    this.clearHold();
    this.video?.pause();
  }
  toggle() {
    if (this.holding) {
      this.clearHold();
      this.lastTime = this.time + 0.001;
      this.video?.play().catch(() => undefined);
      return;
    }
    if (this.video?.paused) this.play();
    else this.pause();
  }
  seek(t: number) {
    const v = this.video;
    if (!v) return;
    this.clearHold();
    const clamped = Math.max(0, Math.min(this.duration || t, t));
    v.currentTime = clamped;
    this.lastTime = clamped;
    this.time = clamped;
    this.timeL.forEach((l) => l());
  }
  step(frames: number) {
    this.pause();
    // Land in the middle of the target frame so rounding never shows the neighbour.
    const f = this.fps;
    const cur = Math.round(this.time * f);
    this.seek((cur + frames) / f + 0.25 / f);
  }
  setRate(r: number) {
    this.rate = r;
    if (this.video) this.video.playbackRate = r;
    this.emitState();
  }
  playQueue(items: QueueItem[]) {
    if (!items.length || !this.video) return;
    this.queue = items;
    this.queueIdx = 0;
    store.set({ selectedEventId: items[0].id });
    this.seek(items[0].start);
    this.play();
    this.emitState();
  }
  stopQueue() {
    this.queue = null;
    this.emitState();
  }

  subscribeTime = (l: L) => {
    this.timeL.add(l);
    return () => this.timeL.delete(l);
  };
  subscribeState = (l: L) => {
    this.stateL.add(l);
    return () => this.stateL.delete(l);
  };
  getStateVersion = () => this.stateVersion;
}

export const player = new Player();

export function useTime() {
  return useSyncExternalStore(player.subscribeTime, () => player.time);
}

/** Re-render on play/pause, rate, playlist and hold changes. */
export function usePlayerState() {
  useSyncExternalStore(player.subscribeState, player.getStateVersion);
  return { playing: player.playing, rate: player.rate, queue: player.queue, queueIdx: player.queueIdx, holding: player.holding };
}

// Local language models for the analyst: WebLLM in the browser (WebGPU) or Ollama on this computer.
// Nothing here talks to a cloud service.
import { useSyncExternalStore } from 'react';
import type { WebWorkerMLCEngine } from '@mlc-ai/web-llm';

export type EngineKind = 'browser' | 'ollama' | 'desktop';

// ------------------------------------------------------------------ the desktop app's bridge

export interface DesktopModel {
  id: string;
  label: string;
  uri: string;
  size: number;
  needs: string;
  note: string;
  minVram: number;
  downloaded: boolean;
}

export interface DesktopInfo {
  machine: { gpu: string | false; vram: number; ram: number; error?: string };
  models: DesktopModel[];
  loaded: string | null;
  downloading: string | null;
}

interface DesktopBridge {
  version: string;
  platform: string;
  log(message: string): void;
  openLogs(): Promise<string>;
  llm: {
    info(): Promise<DesktopInfo>;
    download(id: string): Promise<{ path: string }>;
    cancelDownload(): Promise<void>;
    remove(id: string): Promise<void>;
    onProgress(f: (m: { id: string; done: number; total: number }) => void): () => void;
    generate(
      model: string,
      messages: ChatMsg[],
      onChunk: (chunk: string) => void,
      onStatus: (s: { stage: string; fraction?: number }) => void,
      thinking?: boolean,
    ): Promise<{ id: string; done: Promise<{ text: string }>; abort: () => void }>;
  };
}

/** The desktop app's bridge, or null in a normal browser. */
export const desktop: DesktopBridge | null = (globalThis as { registaDesktop?: DesktopBridge }).registaDesktop ?? null;

/** Where the desktop installers are published. */
export const DOWNLOAD_URL = 'https://github.com/BMKoscak/regista/releases/latest';
export interface ChatMsg {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export const BROWSER_MODELS = [
  { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', label: 'Qwen 2.5 1.5B', size: 'about 1 GB', note: 'Good balance of speed and quality' },
  { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', label: 'Llama 3.2 3B', size: 'about 2 GB', note: 'Writes better, needs a stronger graphics card' },
  { id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', label: 'Llama 3.2 1B', size: 'about 0.7 GB', note: 'Fastest, shortest answers' },
];

export interface LlmState {
  kind: EngineKind;
  browserModel: string;
  desktopModel: string;
  /** Let reasoning models think before writing (slower, often better). */
  thinking: boolean;
  ollamaUrl: string;
  ollamaModel: string;
  ollamaModels: string[];
  status: 'idle' | 'loading' | 'ready' | 'busy' | 'error';
  /** Download or start-up progress, 0..1. */
  progress: number;
  message: string;
}

const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem('regista.llm') ?? '{}') as Partial<LlmState>;
  } catch {
    return {};
  }
})();

let state: LlmState = {
  kind: desktop ? (saved.kind === 'ollama' ? 'ollama' : 'desktop') : saved.kind === 'ollama' ? 'ollama' : 'browser',
  browserModel: saved.browserModel ?? BROWSER_MODELS[0].id,
  desktopModel: saved.desktopModel ?? '',
  thinking: saved.thinking ?? false,
  ollamaUrl: saved.ollamaUrl ?? 'http://localhost:11434',
  ollamaModel: saved.ollamaModel ?? '',
  ollamaModels: [],
  status: 'idle',
  progress: 0,
  message: '',
};
const listeners = new Set<() => void>();

export const llm = {
  get: () => state,
  set(patch: Partial<LlmState>) {
    state = { ...state, ...patch };
    const { kind, browserModel, desktopModel, thinking, ollamaUrl, ollamaModel } = state;
    try {
      localStorage.setItem('regista.llm', JSON.stringify({ kind, browserModel, desktopModel, thinking, ollamaUrl, ollamaModel }));
    } catch {
      /* private mode */
    }
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useLlm<T>(sel: (s: LlmState) => T): T {
  return useSyncExternalStore(llm.subscribe, () => sel(state));
}

export const hasWebGPU = () => typeof navigator !== 'undefined' && 'gpu' in navigator;

// ------------------------------------------------------------------ in the browser

let engine: WebWorkerMLCEngine | null = null;
let engineModel = '';

async function browserEngine(): Promise<WebWorkerMLCEngine> {
  const model = state.browserModel;
  if (engine && engineModel === model) return engine;
  if (!hasWebGPU()) throw new Error('This browser has no WebGPU, which the in-browser model needs. Use Chrome or Edge, or switch to Ollama.');
  llm.set({ status: 'loading', progress: 0, message: 'Starting the model' });
  const webllm = await import('@mlc-ai/web-llm');
  const cached = await webllm.hasModelInCache(model).catch(() => false);
  const onProgress = (r: { progress: number; text: string }) =>
    llm.set({ progress: r.progress, message: cached ? 'Loading the model from this computer' : 'Downloading the model (only the first time)' });
  if (engine) {
    await engine.reload(model);
  } else {
    const worker = new Worker(new URL('../analysis/llm.worker.ts', import.meta.url), { type: 'module' });
    engine = await webllm.CreateWebWorkerMLCEngine(worker, model, { initProgressCallback: onProgress });
  }
  engineModel = model;
  llm.set({ status: 'ready', progress: 1, message: '' });
  return engine;
}

// ------------------------------------------------------------------ Ollama

export async function connectOllama(): Promise<boolean> {
  const base = state.ollamaUrl.replace(/\/+$/, '');
  llm.set({ status: 'loading', progress: 0, message: 'Connecting to Ollama' });
  try {
    const r = await fetch(`${base}/api/tags`);
    if (!r.ok) throw new Error(`Ollama answered ${r.status}`);
    const j = (await r.json()) as { models?: { name: string }[] };
    const names = (j.models ?? []).map((m) => m.name);
    if (!names.length) throw new Error('Ollama is running but has no models. Run "ollama pull llama3.2" first.');
    llm.set({ ollamaModels: names, ollamaModel: names.includes(state.ollamaModel) ? state.ollamaModel : names[0], status: 'ready', message: '' });
    return true;
  } catch (e) {
    const msg =
      e instanceof TypeError ? `Could not reach Ollama at ${base}. Start it with OLLAMA_ORIGINS=${location.origin} so this page is allowed to talk to it.` : (e as Error).message;
    llm.set({ status: 'error', message: msg });
    return false;
  }
}

async function* ollamaStream(messages: ChatMsg[], signal: AbortSignal): AsyncGenerator<string> {
  if (!state.ollamaModels.length && !(await connectOllama())) throw new Error(state.message);
  const base = state.ollamaUrl.replace(/\/+$/, '');
  const r = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: state.ollamaModel, messages, stream: true, options: { temperature: 0.4 } }),
    signal,
  });
  if (!r.ok || !r.body) throw new Error(`Ollama answered ${r.status}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const j = JSON.parse(line) as { message?: { content?: string }; error?: string };
      if (j.error) throw new Error(j.error);
      if (j.message?.content) yield j.message.content;
    }
  }
}

// ------------------------------------------------------------------ one entry point

/** Stream a reply. Calls onText with the whole text so far. */
export async function generate(messages: ChatMsg[], onText: (text: string) => void, signal: AbortSignal): Promise<string> {
  let text = '';
  try {
    if (state.kind === 'desktop' && desktop) {
      if (!state.desktopModel) throw new Error('Pick and download a model first.');
      llm.set({ status: 'loading', progress: 0, message: 'Loading the model onto the graphics card' });
      const run = await desktop.llm.generate(
        state.desktopModel,
        messages,
        (chunk) => {
          if (state.status !== 'busy') llm.set({ status: 'busy', message: '' });
          text += chunk;
          onText(text);
        },
        (st) => {
          if (st.stage === 'loading') llm.set({ status: 'loading', progress: st.fraction ?? 0, message: 'Loading the model onto the graphics card' });
          if (st.stage === 'writing') llm.set({ status: 'busy', message: '' });
        },
        state.thinking,
      );
      const onAbort = () => run.abort();
      signal.addEventListener('abort', onAbort);
      try {
        await run.done;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    } else if (state.kind === 'ollama') {
      llm.set({ status: 'busy', message: '' });
      for await (const piece of ollamaStream(messages, signal)) {
        text += piece;
        onText(text);
      }
    } else {
      const e = await browserEngine();
      llm.set({ status: 'busy', message: '' });
      const onAbort = () => e.interruptGenerate();
      signal.addEventListener('abort', onAbort);
      try {
        const chunks = await e.chat.completions.create({ messages, stream: true, temperature: 0.4, max_tokens: 900 });
        for await (const c of chunks) {
          const piece = c.choices[0]?.delta?.content ?? '';
          if (piece) {
            text += piece;
            onText(text);
          }
        }
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    }
    llm.set({ status: 'ready' });
    return text;
  } catch (err) {
    if ((err as Error).name === 'AbortError' || signal.aborted) {
      llm.set({ status: 'ready' });
      return text;
    }
    llm.set({ status: 'error', message: (err as Error).message });
    throw err;
  }
}

export const SYSTEM_PROMPT = `You are a football analyst helping a coach review a match.
Use only the facts in the match brief below. Never invent players, minutes, scores or events.
When a sentence relies on one of the numbered findings, cite it with its number in square brackets, like [2].
Write plain, direct English. No headings in bold, no emojis.`;

export function reportPrompt(home: string, away: string) {
  return `Write a short match report of about 220 words for the coaches of ${home} and ${away}.
Start with one sentence on what decided the match. Then one paragraph on each team: what worked and what did not.
End with three practical coaching points as a numbered list.`;
}

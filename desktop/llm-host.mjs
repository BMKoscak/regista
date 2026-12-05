// Runs llama.cpp in its own process (an Electron utility process), away from the window.
// Loading native libraries, probing the graphics card and running a model can take seconds and a lot of
// memory; doing that here keeps the app window responsive, and a crash here cannot take the window down.
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { totalmem } from 'node:os';
import { MODELS } from './models.mjs';

const modelsDir = process.env.REGISTA_MODELS_DIR;
mkdirSync(modelsDir, { recursive: true });
const indexPath = join(modelsDir, 'index.json');

const port = process.parentPort;
const send = (msg) => port.postMessage(msg);

// ------------------------------------------------------------------ files

function readIndex() {
  try {
    return JSON.parse(readFileSync(indexPath, 'utf8'));
  } catch {
    return {};
  }
}
function fileFor(id) {
  const p = readIndex()[id];
  return p && existsSync(p) ? p : null;
}

// ------------------------------------------------------------------ llama.cpp

let llamaPromise = null;
let loaded = null; // { id, model, context }
let downloading = null; // { id, controller }
const generations = new Map();

function llama() {
  // The installers ship Vulkan (Windows, Linux) and Metal (macOS) builds; CUDA builds are left out to keep
  // the download small, so do not look for them.
  llamaPromise ??= import('node-llama-cpp').then(async (m) => ({ m, llama: await m.getLlama({ gpu: { type: 'auto', exclude: ['cuda'] }, build: 'never' }) }));
  return llamaPromise;
}

let machinePromise = null;
function machine() {
  machinePromise ??= (async () => {
    try {
      const { llama: l } = await llama();
      const vram = await l.getVramState();
      return { gpu: l.gpu || 'cpu', vram: vram.total, ram: totalmem() };
    } catch (e) {
      return { gpu: 'cpu', vram: 0, ram: totalmem(), error: String(e?.message ?? e) };
    }
  })();
  return machinePromise;
}

async function unload() {
  if (!loaded) return;
  const l = loaded;
  loaded = null;
  await l.context.dispose().catch(() => undefined);
  await l.model.dispose().catch(() => undefined);
}

async function load(id, status) {
  if (loaded?.id === id) return loaded;
  const path = fileFor(id);
  if (!path) throw new Error('Download the model first.');
  await unload();
  const { llama: l } = await llama();
  status({ stage: 'loading', fraction: 0 });
  const model = await l.loadModel({ modelPath: path, gpuLayers: 'auto', onLoadProgress: (f) => status({ stage: 'loading', fraction: f }) });
  const context = await model.createContext({ contextSize: { min: 4096, max: 12288 } });
  loaded = { id, model, context };
  return loaded;
}

// ------------------------------------------------------------------ requests from the main process

const handlers = {
  async info() {
    return {
      machine: await machine(),
      models: MODELS.map((x) => ({ ...x, downloaded: !!fileFor(x.id) })),
      loaded: loaded?.id ?? null,
      downloading: downloading?.id ?? null,
    };
  },

  async download({ id }) {
    const spec = MODELS.find((x) => x.id === id);
    if (!spec) throw new Error('Unknown model');
    if (downloading) throw new Error('Another model is downloading');
    const controller = new AbortController();
    downloading = { id, controller };
    try {
      const { m } = await llama();
      const path = await m.resolveModelFile(spec.uri, {
        directory: modelsDir,
        signal: controller.signal,
        cli: false,
        onProgress: ({ totalSize, downloadedSize }) => send({ type: 'progress', id, done: downloadedSize, total: totalSize }),
      });
      writeFileSync(indexPath, JSON.stringify({ ...readIndex(), [id]: path }, null, 2));
      return { path };
    } finally {
      downloading = null;
    }
  },

  async cancelDownload() {
    downloading?.controller.abort();
  },

  async remove({ id }) {
    if (loaded?.id === id) await unload();
    const f = fileFor(id);
    if (f) rmSync(f, { force: true });
    const idx = readIndex();
    delete idx[id];
    writeFileSync(indexPath, JSON.stringify(idx, null, 2));
  },

  async generate({ rid, model, messages, thinking }) {
    const controller = new AbortController();
    generations.set(rid, controller);
    const status = (s) => send({ type: 'status', rid, ...s });
    try {
      const { m } = await llama();
      const ctx = (await load(model, status)).context;
      const sequence = ctx.getSequence();
      try {
        const system = messages.find((x) => x.role === 'system')?.content ?? '';
        const turns = messages.filter((x) => x.role !== 'system');
        const last = turns.pop();
        const session = new m.LlamaChatSession({ contextSequence: sequence, systemPrompt: system });
        // Earlier turns of the conversation become the chat history.
        session.setChatHistory([
          { type: 'system', text: system },
          ...turns.map((t) => (t.role === 'user' ? { type: 'user', text: t.content } : { type: 'model', response: [t.content] })),
        ]);
        status({ stage: 'writing' });
        const text = await session.prompt(last.content, {
          signal: controller.signal,
          stopOnAbortSignal: true,
          temperature: 0.4,
          maxTokens: 1400,
          // Reasoning models may think briefly before answering; the thoughts are not shown.
          budgets: { thoughtTokens: thinking ? 1024 : 0 },
          onTextChunk: (chunk) => send({ type: 'chunk', rid, chunk }),
        });
        return { text };
      } finally {
        sequence.dispose();
      }
    } finally {
      generations.delete(rid);
    }
  },

  async abort({ rid }) {
    generations.get(rid)?.abort();
  },

  async shutdown() {
    for (const c of generations.values()) c.abort();
    await unload();
  },
};

port.on('message', async (e) => {
  const { id, type, args } = e.data;
  try {
    const value = await handlers[type](args ?? {});
    send({ type: 'result', id, ok: true, value });
  } catch (err) {
    send({ type: 'result', id, ok: false, error: String(err?.message ?? err) });
  }
});

// Look at the graphics card straight away, so the Analyst tab has the answer when it opens.
machine();

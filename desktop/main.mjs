// Regista desktop: the same app as the website, plus a strong language model running on this computer
// through llama.cpp (node-llama-cpp). Everything stays local. The video never leaves the machine.
import { app, BrowserWindow, ipcMain, shell, Menu } from 'electron';
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELS } from './models.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, '..', 'dist');
const modelsDir = join(app.getPath('userData'), 'models');
mkdirSync(modelsDir, { recursive: true });

// ------------------------------------------------------------------ serve the built app on localhost
// A fixed port keeps the same origin between launches, so projects saved in the browser storage stay.
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.gif': 'image/gif',
  '.map': 'application/json',
};

function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let path = normalize(join(webRoot, decodeURIComponent(url.pathname)));
    if (!path.startsWith(webRoot)) {
      res.writeHead(403).end();
      return;
    }
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
    if (!existsSync(path)) {
      res.writeHead(404).end('Not found');
      return;
    }
    const size = statSync(path).size;
    const type = TYPES[extname(path)] ?? 'application/octet-stream';
    // Range requests let the video element seek in the demo match.
    const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Number(range[2]) : size - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      createReadStream(path, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
    createReadStream(path).pipe(res);
  });
  return new Promise((resolve, reject) => {
    const ports = [51923, 51924, 51925, 0];
    const tryNext = () => {
      const port = ports.shift();
      server.once('error', (e) => (ports.length ? tryNext() : reject(e)));
      server.listen(port, '127.0.0.1', () => resolve(server.address().port));
    };
    tryNext();
  });
}

// ------------------------------------------------------------------ the language model
let llamaPromise = null;
let loaded = null; // { id, model, context }
let downloading = null; // { id, controller }
const generations = new Map();

async function llama() {
  if (!llamaPromise) {
    llamaPromise = import('node-llama-cpp').then(async (m) => ({ m, llama: await m.getLlama({ gpu: 'auto' }) }));
  }
  return llamaPromise;
}

// Which downloaded file belongs to which model, so models work offline once they are here.
const indexPath = join(modelsDir, 'index.json');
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

async function machine() {
  try {
    const { llama: l } = await llama();
    const vram = await l.getVramState();
    return { gpu: l.gpu || 'cpu', vram: vram.total, ram: (await import('node:os')).totalmem() };
  } catch (e) {
    return { gpu: 'cpu', vram: 0, ram: (await import('node:os')).totalmem(), error: String(e?.message ?? e) };
  }
}

ipcMain.handle('llm:info', async () => {
  const m = await machine();
  return {
    machine: m,
    models: MODELS.map((x) => ({ ...x, downloaded: !!fileFor(x.id) })),
    loaded: loaded?.id ?? null,
    downloading: downloading?.id ?? null,
  };
});

ipcMain.handle('llm:download', async (e, id) => {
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
      onProgress: ({ totalSize, downloadedSize }) => e.sender.send('llm:progress', { id, done: downloadedSize, total: totalSize }),
    });
    writeFileSync(indexPath, JSON.stringify({ ...readIndex(), [id]: path }, null, 2));
    return { path };
  } finally {
    downloading = null;
  }
});

ipcMain.handle('llm:cancelDownload', () => downloading?.controller.abort());

ipcMain.handle('llm:delete', async (_e, id) => {
  if (loaded?.id === id) await unload();
  const f = fileFor(id);
  if (f) rmSync(f, { force: true });
  const idx = readIndex();
  delete idx[id];
  writeFileSync(indexPath, JSON.stringify(idx, null, 2));
});

async function unload() {
  if (!loaded) return;
  await loaded.context.dispose().catch(() => undefined);
  await loaded.model.dispose().catch(() => undefined);
  loaded = null;
}

async function load(id, send) {
  if (loaded?.id === id) return loaded;
  const path = fileFor(id);
  if (!path) throw new Error('Download the model first.');
  await unload();
  const { llama: l } = await llama();
  send?.({ stage: 'loading', fraction: 0 });
  const model = await l.loadModel({ modelPath: path, gpuLayers: 'auto', onLoadProgress: (f) => send?.({ stage: 'loading', fraction: f }) });
  const context = await model.createContext({ contextSize: { min: 4096, max: 12288 } });
  loaded = { id, model, context };
  return loaded;
}

ipcMain.handle('llm:generate', async (e, { id, model, messages, thinking }) => {
  const controller = new AbortController();
  generations.set(id, controller);
  const send = (status) => e.sender.send('llm:status', { id, ...status });
  try {
    const { m } = await llama();
    const ctx = (await load(model, send)).context;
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
      send({ stage: 'writing' });
      const text = await session.prompt(last.content, {
        signal: controller.signal,
        stopOnAbortSignal: true,
        temperature: 0.4,
        maxTokens: 1400,
        // Reasoning models may think briefly before answering; the thoughts are not shown.
        budgets: { thoughtTokens: thinking ? 1024 : 0 },
        onTextChunk: (chunk) => e.sender.send('llm:chunk', { id, chunk }),
      });
      return { text };
    } finally {
      sequence.dispose();
    }
  } finally {
    generations.delete(id);
  }
});

ipcMain.handle('llm:abort', (_e, id) => generations.get(id)?.abort());

// ------------------------------------------------------------------ window
async function createWindow() {
  const port = await serve();
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#0a0d0c',
    title: 'Regista',
    autoHideMenuBar: true,
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  // Links to other sites open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) shell.openExternal(url);
    return { action: 'deny' };
  });
  await win.loadURL(`http://127.0.0.1:${port}/`);
}

Menu.setApplicationMenu(null);
app.whenReady().then(createWindow);
app.on('window-all-closed', async () => {
  for (const c of generations.values()) c.abort();
  await unload();
  app.quit();
});

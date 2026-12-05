// Regista desktop: the same app as the website, plus a strong language model running on this computer
// through llama.cpp. Everything stays local. The video never leaves the machine.
//
// The main process only serves the page, opens the window and passes messages. The model runs in a
// separate utility process (llm-host.mjs), so loading it can never freeze or blank the window.
import { app, BrowserWindow, ipcMain, shell, Menu, utilityProcess } from 'electron';
import { createServer } from 'node:http';
import { appendFileSync, createReadStream, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, '..', 'dist');

// ------------------------------------------------------------------ log file
// %APPDATA%/Regista/logs/regista.log on Windows. Crashes and errors go here so they can be reported.
const logDir = join(app.getPath('userData'), 'logs');
mkdirSync(logDir, { recursive: true });
const logPath = join(logDir, 'regista.log');
try {
  if (existsSync(logPath) && statSync(logPath).size > 2e6) renameSync(logPath, join(logDir, 'regista.old.log'));
} catch {
  /* keep going */
}
function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
  try {
    appendFileSync(logPath, line);
  } catch {
    /* disk full or read-only */
  }
}
log('start', { version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron });
process.on('uncaughtException', (e) => log('main uncaught', String(e?.stack ?? e)));
process.on('unhandledRejection', (e) => log('main unhandled rejection', String(e?.stack ?? e)));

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

// ------------------------------------------------------------------ the model host process

let host = null;
let nextId = 1;
const pending = new Map(); // id -> { resolve, reject }
const streams = new Map(); // generation id -> webContents
let progressTarget = null;

function startHost() {
  if (host) return host;
  log('starting model host');
  host = utilityProcess.fork(join(here, 'llm-host.mjs'), [], {
    serviceName: 'Regista model',
    stdio: 'pipe',
    env: { ...process.env, REGISTA_MODELS_DIR: join(app.getPath('userData'), 'models') },
  });
  host.stdout?.on('data', (d) => log('model host:', d.toString().trim().slice(0, 500)));
  host.stderr?.on('data', (d) => log('model host error:', d.toString().trim().slice(0, 500)));
  host.on('message', (msg) => {
    if (msg.type === 'result') {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (!p) return;
      if (msg.ok) p.resolve(msg.value);
      else {
        log('model host request failed', msg.error);
        p.reject(new Error(msg.error));
      }
    } else if (msg.type === 'chunk') streams.get(msg.rid)?.send('llm:chunk', { id: msg.rid, chunk: msg.chunk });
    else if (msg.type === 'status') streams.get(msg.rid)?.send('llm:status', { id: msg.rid, ...msg });
    else if (msg.type === 'progress') progressTarget?.send('llm:progress', msg);
  });
  host.on('exit', (code) => {
    log('model host exited', { code });
    host = null;
    for (const p of pending.values()) p.reject(new Error('The model process stopped unexpectedly. Try again; if it keeps happening, pick a smaller model.'));
    pending.clear();
  });
  return host;
}

function ask(type, args) {
  const h = startHost();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    h.postMessage({ id, type, args });
  });
}

ipcMain.handle('llm:info', () => ask('info'));
ipcMain.handle('llm:download', (e, id) => {
  progressTarget = e.sender;
  return ask('download', { id });
});
ipcMain.handle('llm:cancelDownload', () => ask('cancelDownload'));
ipcMain.handle('llm:delete', (_e, id) => ask('remove', { id }));
ipcMain.handle('llm:generate', async (e, { id, model, messages, thinking }) => {
  streams.set(id, e.sender);
  try {
    return await ask('generate', { rid: id, model, messages, thinking });
  } finally {
    streams.delete(id);
  }
});
ipcMain.handle('llm:abort', (_e, id) => ask('abort', { rid: id }));

// Errors from the page, written to the same log.
ipcMain.on('app:log', (_e, message) => log('page:', String(message).slice(0, 4000)));
ipcMain.handle('app:openLogs', () => shell.openPath(logDir));

// ------------------------------------------------------------------ window
async function createWindow() {
  const port = await serve();
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0b0d0c',
    title: 'Regista',
    autoHideMenuBar: true,
    // The app's own top bar is the title bar. Windows and Linux keep their window buttons on the right.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 18 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b0d0c', symbolColor: '#a9b3ad', height: 52 } }),
    show: false,
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  // Links to other sites open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') log('page console:', event.message?.slice(0, 2000));
  });
  // If the page itself crashes, bring it back instead of leaving a blank window.
  win.webContents.on('render-process-gone', (_e, details) => {
    log('page process gone', details);
    if (details.reason !== 'clean-exit' && !win.isDestroyed()) setTimeout(() => win.reload(), 400);
  });
  win.on('unresponsive', () => log('window unresponsive'));
  win.on('responsive', () => log('window responsive again'));
  await win.loadURL(`http://127.0.0.1:${port}/`);
}

app.on('child-process-gone', (_e, details) => log('child process gone', details));
Menu.setApplicationMenu(null);
app.whenReady().then(createWindow);
// Start the model process early so the graphics card check is done before the Analyst tab opens.
app.whenReady().then(() => setTimeout(() => ask('info').catch((e) => log('model probe failed', String(e))), 1500));
app.on('window-all-closed', async () => {
  if (host) await Promise.race([ask('shutdown').catch(() => undefined), new Promise((r) => setTimeout(r, 1500))]);
  host?.kill();
  app.quit();
});

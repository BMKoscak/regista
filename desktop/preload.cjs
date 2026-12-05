// The bridge between the app page and the desktop features. Only these calls are exposed.
const { contextBridge, ipcRenderer } = require('electron');

const listeners = { chunk: new Map(), status: new Map(), progress: new Set() };
ipcRenderer.on('llm:chunk', (_e, m) => listeners.chunk.get(m.id)?.(m.chunk));
ipcRenderer.on('llm:status', (_e, m) => listeners.status.get(m.id)?.(m));
ipcRenderer.on('llm:progress', (_e, m) => listeners.progress.forEach((f) => f(m)));

contextBridge.exposeInMainWorld('registaDesktop', {
  version: process.env.npm_package_version || '',
  platform: process.platform,
  /** Write a line to the app's log file. */
  log: (message) => ipcRenderer.send('app:log', String(message)),
  openLogs: () => ipcRenderer.invoke('app:openLogs'),
  llm: {
    info: () => ipcRenderer.invoke('llm:info'),
    download: (id) => ipcRenderer.invoke('llm:download', id),
    cancelDownload: () => ipcRenderer.invoke('llm:cancelDownload'),
    remove: (id) => ipcRenderer.invoke('llm:delete', id),
    onProgress: (f) => {
      listeners.progress.add(f);
      return () => listeners.progress.delete(f);
    },
    async generate(model, messages, onChunk, onStatus, thinking) {
      const id = Math.random().toString(36).slice(2);
      listeners.chunk.set(id, onChunk);
      listeners.status.set(id, onStatus);
      const run = ipcRenderer.invoke('llm:generate', { id, model, messages, thinking: !!thinking }).finally(() => {
        listeners.chunk.delete(id);
        listeners.status.delete(id);
      });
      return { id, done: run, abort: () => ipcRenderer.invoke('llm:abort', id) };
    },
  },
});

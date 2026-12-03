// Autosave to IndexedDB. Projects are small JSON; videos stay where they are on disk.
import { store } from './store';
import { Project } from './types';

const DB = 'regista';
const VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(storeName: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const req = fn(t.objectStore(storeName));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const saveProject = (p: Project) => tx('projects', 'readwrite', (s) => s.put(p));
export const deleteProject = (id: string) => tx('projects', 'readwrite', (s) => s.delete(id));
export const listProjects = async () => {
  const all = await tx<Project[]>('projects', 'readonly', (s) => s.getAll());
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
};
export const getProject = (id: string) => tx<Project | undefined>('projects', 'readonly', (s) => s.get(id));

/** Chrome and Edge can keep a handle to the video file so a project reopens without a file picker. */
export const saveHandle = (projectId: string, h: FileSystemFileHandle) => tx('handles', 'readwrite', (s) => s.put(h, projectId));
export const getHandle = (projectId: string) => tx<FileSystemFileHandle | undefined>('handles', 'readonly', (s) => s.get(projectId));

export async function findProjectForVideo(name: string, size: number): Promise<Project | null> {
  try {
    const all = await listProjects();
    return all.find((p) => p.video && !p.video.demo && p.video.name === name && p.video.size === size) ?? null;
  } catch {
    return null;
  }
}

let timer: number | undefined;
export function startAutosave() {
  store.onProjectChange((p) => {
    if (p.video?.demo) return; // the demo resets on every visit
    window.clearTimeout(timer);
    timer = window.setTimeout(() => saveProject(p).catch(() => undefined), 500);
  });
}

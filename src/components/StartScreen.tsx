import { useEffect, useRef, useState } from 'react';
import { importProjectFile, openDemo, openLink, openRecent, openVideo } from '../lib/actions';
import { deleteProject, listProjects } from '../lib/persist';
import { store, toast } from '../lib/store';
import { runAnalysis } from '../lib/analysis';
import { Project } from '../lib/types';
import { AiCamera, Cone, Download, Github, Mark, Play, Trash } from './Icons';
import { tour } from '../lib/tour';
import { desktop, DOWNLOAD_URL } from '../lib/llm';
import { LinkForm } from './LinkForm';

export const REPO_URL = 'https://github.com/BMKoscak/regista';

export async function pickVideo(inputRef: React.RefObject<HTMLInputElement | null>) {
  if (window.showOpenFilePicker) {
    try {
      const [h] = await window.showOpenFilePicker({
        types: [{ description: 'Match video', accept: { 'video/*': ['.mp4', '.m4v', '.mov', '.webm', '.mkv'] } }],
      });
      await openVideo(await h.getFile(), h);
      return;
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return;
    }
  }
  inputRef.current?.click();
}

export async function handleDrop(e: React.DragEvent) {
  e.preventDefault();
  const item = [...e.dataTransfer.items].find((i) => i.kind === 'file');
  const file = e.dataTransfer.files[0];
  if (!file) return;
  if (file.name.endsWith('.json')) return importProjectFile(file);
  let handle: FileSystemFileHandle | undefined;
  try {
    const h = await item?.getAsFileSystemHandle?.();
    if (h && h.kind === 'file') handle = h as FileSystemFileHandle;
  } catch {
    /* handles are a bonus */
  }
  await openVideo(file, handle);
}

export function StartScreen() {
  const [recent, setRecent] = useState<Project[]>([]);
  const [dragging, setDragging] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const projRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listProjects()
      .then(setRecent)
      .catch(() => setRecent([]));
  }, []);

  // Shareable entry points: ?demo opens the demo match (?demo=scan watches it analyse, ?demo=camera shows
  // the AI camera on the wide shot), ?video=<link> opens a YouTube or video link.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const video = q.get('video');
    if (!q.has('demo') && !video) return;
    history.replaceState(null, '', location.pathname);
    if (video) openLink(video);
    else if (q.get('demo') === 'camera') demo(false, false, true);
    else demo(q.get('demo') === 'scan');
  }, []);

  async function demo(scan = false, learn = false, wide = false) {
    setLoadingDemo(true);
    try {
      if (learn) tour.start(true);
      await openDemo(scan || learn, wide);
      if (wide) store.set({ cameraMode: 'follow' });
      if (scan && !learn) {
        store.set({ clipTab: 'suggested' });
        runAnalysis();
      }
    } catch {
      toast('The demo match could not be loaded. Check your connection and try again.', 'error');
      setLoadingDemo(false);
    }
  }

  return (
    <main
      className={`start ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        handleDrop(e);
      }}
    >
      <header className="start-top">
        <span className="wordmark">
          <Mark />
          regista
        </span>
        <span className="start-links">
          {!desktop && (
            <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer" className="btn btn-ghost" title="Windows, macOS and Linux. Runs much bigger AI models on your graphics card.">
              <Download /> Desktop app
            </a>
          )}
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="btn btn-ghost">
            <Github /> Source on GitHub
          </a>
        </span>
      </header>

      <section className="pitch-hero">
        <div className="pitch">
          <div className="pitch-half l">
            <h1 className="hero-title">
              Read the game.
              <br />
              Cut the film.
            </h1>
            <p className="hero-copy">
              Let Regista find the goals, chances and fouls, or tag the match yourself as you watch. Draw on any frame, follow a player, and export highlight reels. It all runs in
              your browser, and your video never leaves this computer.
            </p>
          </div>
          <button className="centre-spot" onClick={() => pickVideo(fileRef)} aria-label="Open a match video">
            <Play />
            <span className="spot-hint">{dragging ? 'Drop it here' : 'Drop a match video on the centre spot'}</span>
          </button>
          <div className="pitch-half r">
            <div className="hero-actions">
              <button className="btn btn-primary" onClick={() => pickVideo(fileRef)}>
                Open match video
              </button>
              <LinkForm />
              <button className="btn learn" onClick={() => demo(false, true)} disabled={loadingDemo} title="Opens the demo match with a checklist that ticks itself off as you go">
                <Cone /> {loadingDemo ? 'Loading the demo match…' : 'Learn with the demo match'}
              </button>
              <button className="btn learn" onClick={() => demo(false, false, true)} disabled={loadingDemo} title="The demo match filmed from one fixed camera on the stand, with the AI camera following the play">
                <AiCamera /> See the AI camera on a wide shot
              </button>
              <div className="quiet-actions">
                <button className="btn btn-ghost" onClick={() => demo()} disabled={loadingDemo} title="The demo match with every moment already tagged">
                  Open the tagged demo
                </button>
                <button className="btn btn-ghost" onClick={() => demo(true)} disabled={loadingDemo} title="Opens the demo with no tags and lets the match scan find the moments">
                  Watch it analyse the demo
                </button>
                <button className="btn btn-ghost" onClick={() => projRef.current?.click()}>
                  Open a project file
                </button>
              </div>
            </div>
            <p className="hero-note">Files: MP4, MOV and WebM. Links: YouTube, or any link that plays the video file itself.</p>
          </div>
        </div>
        <input ref={fileRef} type="file" accept="video/*,.mkv" hidden onChange={(e) => e.target.files?.[0] && openVideo(e.target.files[0])} />
        <input ref={projRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && importProjectFile(e.target.files[0])} />
      </section>

      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-h">
          <h2 id="recent-h">Recent matches</h2>
          <ul>
            {recent.slice(0, 8).map((p) => (
              <li key={p.id}>
                <button className="open" onClick={() => openRecent(p.id)}>
                  <strong>{p.title}</strong>
                  <span className="meta">
                    {p.teams.home.name} v {p.teams.away.name}, {p.events.length} clips, edited {new Date(p.updatedAt).toLocaleDateString()}
                  </span>
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Delete ${p.title}`}
                  onClick={async () => {
                    if (!confirm(`Delete "${p.title}" and its tags from this browser? The video file is not touched.`)) return;
                    await deleteProject(p.id);
                    setRecent((r) => r.filter((x) => x.id !== p.id));
                  }}
                >
                  <Trash />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="start-foot">
        <span>Free and open source under the MIT licence.</span>
        <span>Tags are saved in this browser. Save a project file to share them with another coach.</span>
      </footer>
    </main>
  );
}

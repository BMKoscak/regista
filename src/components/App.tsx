import { useApp } from '../lib/store';
import { desktop } from '../lib/llm';
import { StartScreen } from './StartScreen';
import { Workspace } from './Workspace';
import { Toasts } from './Toasts';
import { ErrorBoundary } from './ErrorBoundary';

// In the desktop app the window title is just the name.
if (desktop) {
  document.title = 'Regista';
  // The desktop window has no title bar of its own; the top bar takes its place.
  document.documentElement.classList.add('desktop', `os-${desktop.platform}`);
}

export function App() {
  const hasProject = useApp((s) => !!s.project);
  return (
    <>
      <ErrorBoundary name="main">{hasProject ? <Workspace /> : <StartScreen />}</ErrorBoundary>
      <Toasts />
    </>
  );
}

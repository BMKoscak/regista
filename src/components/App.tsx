import { useApp } from '../lib/store';
import { desktop } from '../lib/llm';
import { StartScreen } from './StartScreen';
import { Workspace } from './Workspace';
import { Toasts } from './Toasts';

// In the desktop app the window title is just the name.
if (desktop) document.title = 'Regista';

export function App() {
  const hasProject = useApp((s) => !!s.project);
  return (
    <>
      {hasProject ? <Workspace /> : <StartScreen />}
      <Toasts />
    </>
  );
}

import { useApp } from '../lib/store';
import { StartScreen } from './StartScreen';
import { Workspace } from './Workspace';
import { Toasts } from './Toasts';

export function App() {
  const hasProject = useApp((s) => !!s.project);
  return (
    <>
      {hasProject ? <Workspace /> : <StartScreen />}
      <Toasts />
    </>
  );
}

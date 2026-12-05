import { Component, ReactNode } from 'react';
import { desktop } from '../lib/llm';

/** Report anything that goes wrong to the desktop app's log file. */
export function reportError(where: string, err: unknown) {
  const text = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  desktop?.log(`${where}: ${text}`);
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', (e) => reportError('error', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportError('unhandled rejection', e.reason));
}

/**
 * Keeps one part of the app from taking the whole window down. If a view fails to draw, it shows what
 * happened and a way back instead of an empty screen.
 */
export class ErrorBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    reportError(`${this.props.name} view`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h2>The {this.props.name} view stopped working</h2>
        <p>Your project is safe; nothing was lost. Try again, and if it keeps happening, the details below help fix it.</p>
        <pre>{this.state.error.message}</pre>
        <div className="crash-actions">
          <button className="btn btn-primary" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
          <button className="btn" onClick={() => location.reload()}>
            Reload Regista
          </button>
          {desktop && (
            <button className="btn btn-ghost" onClick={() => desktop!.openLogs()}>
              Open the log folder
            </button>
          )}
        </div>
      </div>
    );
  }
}

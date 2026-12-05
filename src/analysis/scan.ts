// Main-thread side of the match scanner.
import type { ScanMessage, ScanRequest, ScanResult } from './scan.worker';
import type { DetectorTier } from './detector';

export type { ScanResult } from './scan.worker';

export interface ScanHandle {
  promise: Promise<ScanResult>;
  cancel: () => void;
}

export function startScan(
  source: Blob | string,
  opts: { step: number; audio: boolean; video: boolean; tier: DetectorTier | null; base: string; stamps?: number[] },
  onProgress: (stage: string, fraction: number, backend?: string) => void,
): ScanHandle {
  const worker = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' });
  let rejectFn: (e: Error) => void = () => undefined;
  const promise = new Promise<ScanResult>((resolve, reject) => {
    rejectFn = reject;
    worker.onmessage = (e: MessageEvent<ScanMessage>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress(m.stage, m.fraction, m.backend);
      if (m.type === 'done') {
        worker.terminate();
        resolve(m.result);
      }
      if (m.type === 'error') {
        worker.terminate();
        reject(new Error(m.message));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'The match scan stopped unexpectedly.'));
    };
  });
  const req: ScanRequest = { type: 'scan', source, ...opts };
  worker.postMessage(req);
  return {
    promise,
    cancel: () => {
      worker.terminate();
      rejectFn(new DOMException('Scan cancelled', 'AbortError'));
    },
  };
}

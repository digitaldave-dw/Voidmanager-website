/**
 * IFC → Fragments in a web worker (ifcConvertWorker.ts). One worker per file, ended when it is done,
 * so web-ifc's memory for a large model is given back.
 */

import type { ConvertMessage, ConvertRequest } from './ifcConvertWorker';

export interface ConvertProgress {
  /** 0–100 */
  percent: number;
  process?: string;
  state?: string;
}

/**
 * Converts `bytes` (an IFC file) to a Fragments file. The bytes are handed to the worker: read what you
 * need from them (the project origin) first.
 */
export function convertIfc(bytes: Uint8Array, wasmPath: string, onProgress?: (p: ConvertProgress) => void): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./ifcConvertWorker.ts', import.meta.url), { type: 'module', name: 'ifc-convert' });
    const finish = () => worker.terminate();
    worker.onmessage = (event: MessageEvent<ConvertMessage>) => {
      const message = event.data;
      if (message.kind === 'progress') {
        onProgress?.(message);
      } else if (message.kind === 'done') {
        finish();
        resolve(message.fragments);
      } else {
        finish();
        reject(new Error(message.message));
      }
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || 'The IFC converter stopped.'));
    };
    const request: ConvertRequest = { bytes, wasmPath };
    worker.postMessage(request, [bytes.buffer]);
  });
}

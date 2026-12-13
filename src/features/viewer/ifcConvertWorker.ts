/**
 * Converts an IFC file to a Fragments file off the main thread, so a large model does not freeze the page.
 * Same settings as the viewer's IfcLoader: web-ifc's COORDINATE_TO_ORIGIN and the extra element classes.
 *
 * In:  { bytes: Uint8Array, wasmPath: string }  (bytes transferred)
 * Out: { kind: 'progress', percent, process?, state? } … then { kind: 'done', fragments } or { kind: 'error', message }
 */

import { IfcImporter } from '@thatopen/fragments';
import { addMissingElementClasses } from './importerClasses';

export interface ConvertRequest {
  bytes: Uint8Array;
  wasmPath: string;
}

export type ConvertMessage =
  | { kind: 'progress'; percent: number; process?: string; state?: string }
  | { kind: 'done'; fragments: Uint8Array }
  | { kind: 'error'; message: string };

const post = (message: ConvertMessage, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(message, transfer);

self.onmessage = async (event: MessageEvent<ConvertRequest>) => {
  const { bytes, wasmPath } = event.data;
  try {
    const importer = new IfcImporter();
    importer.wasm = { path: wasmPath, absolute: true };
    importer.webIfcSettings = { COORDINATE_TO_ORIGIN: true };
    addMissingElementClasses(importer);
    const fragments = await importer.process({
      bytes,
      progressCallback: (progress: number, data?: { process?: string; state?: string }) =>
        post({ kind: 'progress', percent: Math.min(100, Math.max(0, progress * 100)), process: data?.process, state: data?.state }),
    });
    post({ kind: 'done', fragments }, [fragments.buffer]);
  } catch (e) {
    post({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};

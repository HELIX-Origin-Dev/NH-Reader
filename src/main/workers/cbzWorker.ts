/**
 * CBZ packing worker.
 *
 * Packing is CPU-bound (CRC-32 over every page), so it runs off the main
 * thread to keep the UI responsive during a large download. This worker is
 * deliberately single-purpose: receive entries, write the archive, report the
 * size.
 *
 * Data arrives via `workerData`, which is structured-cloned — typed arrays
 * come through as `Uint8Array`, not `Buffer`, so they are re-wrapped before
 * being handed to the writer.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { writeCbzArchive, type CbzEntry } from '../services/cbzWriter';

interface WorkerRequest {
  outputPath: string;
  entries: Array<{ name: string; data: Uint8Array }>;
}

function main(): void {
  const { outputPath, entries } = workerData as WorkerRequest;

  const payload: CbzEntry[] = entries.map((e) => ({
    name: e.name,
    data: Buffer.from(e.data),
  }));

  const bytes = writeCbzArchive(outputPath, payload);
  parentPort?.postMessage({ ok: true, bytes });
}

try {
  main();
} catch (err) {
  parentPort?.postMessage({
    ok: false,
    error: err instanceof Error ? err.message : String(err),
  });
}

/**
 * CBZ writer — a zero-dependency STORE-mode ZIP builder.
 *
 * CBZ is a ZIP archive of comic pages. Images (JPEG/PNG/WebP/AVIF) are already
 * compressed, so **STORE** mode is used throughout: no deflate pass, which makes
 * packing effectively instantaneous and produces an archive every comic reader
 * on Windows/macOS/Linux can open.
 *
 * The archive layout is written by hand (local file headers, central directory,
 * End-Of-Central-Directory) rather than via a dependency, so there is no
 * third-party ZIP library in the tree and no version drift in the container
 * format.
 *
 * **This is CPU-bound and synchronous by design.** It is meant to be called from
 * a worker thread (`workers/cbzWorker.ts`) where blocking is fine and the main
 * thread stays responsive. Do not call it from the main process.
 */
import fs from 'node:fs';
import path from 'node:path';

// ── CRC-32 (IEEE 802.3 polynomial, as required by the ZIP spec) ───────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ── Types ─────────────────────────────────────────────────────────────────

export interface CbzEntry {
  /** Entry path inside the archive. Backslashes are normalised to `/`. */
  name: string;
  data: Buffer;
}

/** ZIP structure constants — these are format-defined, do not change them. */
const LOCAL_HEADER_SIG = 0x04034b50;
const CENTRAL_HEADER_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const EOCD_SIZE = 22;

const COMPRESSION_STORE = 0;
const VERSION_NEEDED = 20; // 2.0 — required for the UTF-8 flag
/** Bit 11: filename is UTF-8 encoded. */
const FLAG_UTF8 = 0x0800;

/**
 * Build a CBZ/ZIP archive and write it to disk.
 *
 * @returns the size of the written file in bytes
 * @throws if an entry has an empty name, or the target directory is unwritable
 */
export function writeCbzArchive(outputPath: string, entries: CbzEntry[]): number {
  if (entries.length === 0) {
    throw new Error('Cannot write a CBZ archive with no entries.');
  }

  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    // Normalise separators so archives are portable regardless of the OS that
    // produced the entry names.
    const name = entry.name.replace(/\\/g, '/');
    if (!name) {
      throw new Error('Cannot write a CBZ entry with an empty name.');
    }

    const nameBuf = Buffer.from(name, 'utf8');
    const data = entry.data;
    const crc = crc32(data);
    const size = data.length;

    // ── Local file header (30 bytes + filename) ──
    const localHdr = Buffer.alloc(LOCAL_HEADER_SIZE);
    localHdr.writeUInt32LE(LOCAL_HEADER_SIG, 0);
    localHdr.writeUInt16LE(VERSION_NEEDED, 4);
    localHdr.writeUInt16LE(FLAG_UTF8, 6);
    localHdr.writeUInt16LE(COMPRESSION_STORE, 8);
    localHdr.writeUInt16LE(0, 10); // last mod time (0 = unset)
    localHdr.writeUInt16LE(0, 12); // last mod date (0 = unset)
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(size, 18); // compressed size
    localHdr.writeUInt32LE(size, 22); // uncompressed size (identical in STORE)
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28); // extra field length

    localChunks.push(localHdr, nameBuf, data);

    // ── Central directory header (46 bytes + filename) ──
    const centralHdr = Buffer.alloc(CENTRAL_HEADER_SIZE);
    centralHdr.writeUInt32LE(CENTRAL_HEADER_SIG, 0);
    centralHdr.writeUInt16LE(VERSION_NEEDED, 4); // version made by
    centralHdr.writeUInt16LE(VERSION_NEEDED, 6); // version needed
    centralHdr.writeUInt16LE(FLAG_UTF8, 8);
    centralHdr.writeUInt16LE(COMPRESSION_STORE, 10);
    centralHdr.writeUInt16LE(0, 12); // last mod time
    centralHdr.writeUInt16LE(0, 14); // last mod date
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(size, 20);
    centralHdr.writeUInt32LE(size, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30); // extra length
    centralHdr.writeUInt16LE(0, 32); // comment length
    centralHdr.writeUInt16LE(0, 34); // disk number start
    centralHdr.writeUInt16LE(0, 36); // internal attributes
    centralHdr.writeUInt32LE(0, 38); // external attributes
    centralHdr.writeUInt32LE(offset, 42); // local header offset

    centralChunks.push(centralHdr, nameBuf);
    offset += LOCAL_HEADER_SIZE + nameBuf.length + size;
  }

  const centralBuf = Buffer.concat(centralChunks);

  // ── End of central directory record (22 bytes) ──
  const eocd = Buffer.alloc(EOCD_SIZE);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with central directory
  eocd.writeUInt16LE(entries.length, 8); // entries on this disk
  eocd.writeUInt16LE(entries.length, 10); // total entries
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16); // offset of central directory
  eocd.writeUInt16LE(0, 20); // comment length

  const finalBuf = Buffer.concat([...localChunks, centralBuf, eocd]);

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, finalBuf);
  return finalBuf.length;
}

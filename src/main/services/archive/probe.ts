/**
 * Archiver discovery — probing, never file-type associations.
 *
 * Reading the *default handler* on Windows 11 means parsing `UserChoice`,
 * protected by a machine-bound hash and the UCPD kernel driver — unreliable
 * to read, not ours to write. So we probe: known install directories from the
 * platform adapter (OS-specific) plus `PATH`, for each adapter's executable
 * spellings. First hit per adapter wins; `verify` filters same-name
 * wrong-tool cases (GNU tar posing as bsdtar).
 *
 * Ranking — "capability first, then speed" (§3.5): tier
 * (bundled → system; installed probing removed org-wide), then format
 * coverage (more is better), then declaration order.
 */
import fs from 'node:fs';
import path from 'node:path';

import { getPlatform } from '../../platform';
import { defaultAdapters } from './adapters';
import type { ArchiverAdapter, BoundArchiver, CommandRunner } from './types';

export interface ProbeOptions {
  /** Defaults to the standard adapter registry. */
  adapters?: readonly ArchiverAdapter[];
  /** File existence check — injectable for tests. */
  exists?: (candidatePath: string) => boolean;
  /** PATH value; defaults to the environment's. */
  pathEnv?: string | undefined;
  /** Extra directories searched before the platform's list. */
  extraDirs?: readonly string[];
}

const TIER_RANK = { bundled: 0, system: 1, installed: 2 } as const;

/**
 * Discover usable archivers, best first. Never throws for "nothing found" —
 * an empty result is a legitimate state the caller reports clearly.
 */
export async function probeArchivers(
  runner: CommandRunner,
  options: ProbeOptions = {}
): Promise<BoundArchiver[]> {
  const adapters = options.adapters ?? defaultAdapters();
  const exists = options.exists ?? ((candidate) => fs.existsSync(candidate));

  const globalDirs = [
    ...(options.extraDirs ?? []),
    ...getPlatform().searchProgramDirs(),
    ...(options.pathEnv ?? process.env.PATH ?? '').split(path.delimiter).filter(Boolean),
  ];

  const found: BoundArchiver[] = [];

  for (const adapter of adapters) {
    const dirs = [...(adapter.searchDirs ?? []), ...globalDirs];
    for (const name of adapter.executables) {
      const hit = dirs.map((dir) => path.join(dir, name)).find(exists);
      if (!hit) continue;

      if (adapter.verify && !(await adapter.verify(runner, hit))) {
        // Right name, wrong tool — keep looking through other spellings.
        continue;
      }

      found.push(adapter.bind(hit, runner));
      break; // one working executable per adapter is enough
    }
  }

  // Array.prototype.sort is stable — declaration order breaks ties.
  return found.sort((a, b) => {
    const tier = TIER_RANK[a.info.tier] - TIER_RANK[b.info.tier];
    return tier !== 0 ? tier : b.formats.length - a.formats.length;
  });
}

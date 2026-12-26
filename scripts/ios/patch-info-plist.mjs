/**
 * iOS project initializer (idempotent).
 *
 * Runs `tauri ios init` when the generated project is absent.
 * Holiday alternate-icon switching has been removed.
 *
 * Usage: node scripts/ios/patch-info-plist.mjs   (from repo root)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const appleRoot = path.join(repoRoot, 'src-tauri', 'gen', 'apple');

function findFile(root, name) {
  if (!fs.existsSync(root)) return null;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(p, name);
      if (hit) return hit;
    } else if (entry.name === name) {
      return p;
    }
  }
  return null;
}

if (!findFile(appleRoot, 'Info.plist')) {
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tauri', 'ios', 'init'], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}
console.log('ios project ready (no holiday alternate icons)');

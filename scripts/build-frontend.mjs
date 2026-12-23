/**
 * Hash-gated frontend build (beforeBuildCommand).
 *
 * Rebuilds the Vite frontend only when its inputs changed: hashes
 * src/**, vite.config.mts, tsconfig.json, package.json and
 * package-lock.json, and compares against dist/.frontend-hash.
 * A matching stamp with dist/index.html present skips the rebuild
 * entirely (repeat local builds and CI legs that restore the dist
 * artifact from the single publish-job build). Force with
 * NH_FRONTEND_FORCE=1.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const stampPath = path.join(distDir, '.frontend-hash');

function collectFiles(dir, base, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (entry.isDirectory()) collectFiles(full, base, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function frontendHash() {
  const inputs = [];
  collectFiles(path.join(root, 'src'), root, inputs);
  for (const name of ['vite.config.mts', 'tsconfig.json', 'package.json', 'package-lock.json']) {
    if (fs.existsSync(path.join(root, name))) inputs.push(name);
  }
  inputs.sort();
  const hash = crypto.createHash('sha256');
  for (const rel of inputs) {
    hash.update(rel, 'utf8');
    hash.update(Buffer.from([0]));
    hash.update(fs.readFileSync(path.join(root, rel)));
    hash.update(Buffer.from([0]));
  }
  return hash.digest('hex');
}

const hash = frontendHash();
if (process.argv.includes('--print-hash')) {
  console.log(hash);
  process.exit(0);
}
const indexHtml = path.join(distDir, 'index.html');
const stamped = fs.existsSync(stampPath) ? fs.readFileSync(stampPath, 'utf8').trim() : '';
const forced = process.env.NH_FRONTEND_FORCE === '1';

if (!forced && stamped === hash && fs.existsSync(indexHtml)) {
  console.log('[build-frontend] inputs unchanged — skipping Vite build (dist is current)');
  process.exit(0);
}

// Invoke Vite's bin directly (the "build" npm script is exactly
// `vite build`) — avoids shell spawning entirely, no DEP0190.
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const result = spawnSync(process.execPath, [viteBin, 'build'], {
  cwd: root,
  stdio: 'inherit',
});
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(stampPath, hash + '\n');
console.log('[build-frontend] Vite build complete, stamp updated');

/**
 * Android manifest patcher (idempotent).
 *
 * Runs `tauri android init` when the generated project is absent, then
 * ensures INTERNET is declared in
 * gen/android/app/src/main/AndroidManifest.xml (the NH reader API and
 * image CDN traffic needs it; Tauri templates normally include it,
 * this guards against template changes dropping it).
 *
 * Usage: node scripts/android/patch-manifest.mjs   (from repo root)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const manifestPath = path.join(repoRoot, 'src-tauri', 'gen', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tauri', 'android', 'init'], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}
if (!fs.existsSync(manifestPath)) {
  throw new Error(`AndroidManifest.xml not found after init: ${manifestPath}`);
}

let xml = fs.readFileSync(manifestPath, 'utf8');

if (!xml.includes('android.permission.INTERNET')) {
  const m = xml.match(/<manifest[^>]*>/);
  if (!m) throw new Error('manifest element not found');
  const at = m.index + m[0].length;
  xml = xml.slice(0, at) + '\n    <uses-permission android:name="android.permission.INTERNET" />' + xml.slice(at);
  fs.writeFileSync(manifestPath, xml);
  console.log('manifest patched: uses-permission INTERNET');
} else {
  console.log('manifest already up to date');
}

/**
 * Branding-kit app icon resolution shared by the window/taskbar icon,
 * auth windows, and desktop notifications. The per-OS file comes from
 * the platform adapter's `windowChrome().iconFile` under `build/icons/`
 * (repo layout in dev; `app.asar.unpacked` in packaged builds — the
 * packager ships build/icons unpacked alongside the asar).
 */
import { app, type BrowserWindow, nativeImage, type NativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getPlatform } from '../platform';
import log from './appLogger';

function candidatePaths(rel: string): string[] {
  const candidates: string[] = [];
  if (app.isPackaged) {
    candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'icons', rel));
  } else {
    // Walk up from this module: dev layouts differ between tsc output
    // (dist-electron/main/services/) and single-file esbuild bundles
    // (dist-electron/main/), so anchor on the first ancestor containing
    // build/icons/.
    let dir = __dirname;
    for (let i = 0; i < 6; i++) {
      candidates.push(path.join(dir, 'build', 'icons', rel));
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return candidates;
}

export function resolveAppIconPath(): string | undefined {
  const rel = getPlatform().windowChrome().iconFile;
  if (!rel) return undefined;
  const primary = candidatePaths(rel);
  const pngFallback = primary.map((c) => c.replace(/\.ico$/i, '.png'));
  const seen = new Set<string>();
  for (const candidate of [...primary, ...pngFallback]) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Decoded window/taskbar icon. Prefers the platform adapter's `iconFile`
 * (`.ico` on Windows, `.icns` on macOS, `linux/png/512x512.png` on Linux)
 * and falls back to a sibling `.png` if `.ico` is absent or decodes empty.
 * Callers should pass the image to `BrowserWindow({ icon })` AND call
 * `win.setIcon(img)` because Electron honours `icon:` inconsistently across
 * platforms/dev launches.
 */
export function getWindowIconImage(): NativeImage | undefined {
  const rel = getPlatform().windowChrome().iconFile;
  if (!rel) return undefined;
  const primary = candidatePaths(rel);
  const pngFallback = primary.map((c) => c.replace(/\.ico$/i, '.png'));
  const seen = new Set<string>();
  const existing: string[] = [];
  for (const candidate of [...primary, ...pngFallback]) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (!fs.existsSync(candidate)) continue;
    existing.push(candidate);
    const image = nativeImage.createFromPath(candidate);
    if (!image.isEmpty()) return image;
  }
  if (existing.length === 0) {
    log.warn(`[main] no window icon found (${rel}) — falling back to the app executable icon`);
  } else {
    log.warn(
      `[main] window icon(s) decoded empty (${existing.join(', ')}) — falling back to the app executable icon`
    );
  }
  return undefined;
}

/**
 * Apply the resolved branding icon to a BrowserWindow. On Windows,
 * passing the verified `.ico` file path lets Electron load the true
 * multi-resolution Win32 HICON (16/24/32/48/256) directly via
 * `LoadImageW` for sharp taskbar/Alt-Tab rendering. When packaged and
 * no icon file is found under `build/icons/`, extract the embedded icon
 * from the packaged app executable (`process.execPath`, e.g.
 * `NH Reader.exe`) — never fall back to the stock Electron framework exe.
 */
export function applyWindowIcon(win: BrowserWindow, preloaded?: NativeImage): void {
  const iconPath = resolveAppIconPath();
  const img = preloaded ?? getWindowIconImage();
  if (iconPath && img && !img.isEmpty()) {
    win.setIcon(getPlatform().id === 'windows' && /\.ico$/i.test(iconPath) ? iconPath : img);
    return;
  }
  if (img && !img.isEmpty()) {
    win.setIcon(img);
    return;
  }
  const execBase = path.basename(process.execPath).toLowerCase();
  if (!app.isPackaged || execBase === 'electron.exe' || execBase === 'electron') {
    log.error('[main] window icon missing — refusing to fall back to framework electron binary');
    return;
  }
  void app
    .getFileIcon(process.execPath, { size: 'large' })
    .then((exeIcon) => {
      if (!exeIcon.isEmpty() && !win.isDestroyed()) {
        win.setIcon(exeIcon);
      }
    })
    .catch((err) => {
      log.warn(
        `[main] failed to extract app executable icon from ${process.execPath}: ${err instanceof Error ? err.message : String(err)}`
      );
    });
}

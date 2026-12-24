/**
 * Android manifest patcher (idempotent).
 *
 * Runs `tauri android init` when the generated project is absent, then
 * ensures INTERNET is declared in
 * gen/android/app/src/main/AndroidManifest.xml (the NH reader API and
 * image CDN traffic needs it; Tauri templates normally include it,
 * this guards against template changes dropping it).
 *
 * Also applies the warnings-as-errors Gradle config (org policy:
 * warnings are defects): Java source/target 8 → 17 in the generated
 * app build file when present, the AGP-sanctioned suppressions for
 * the JDK 21 source-8 deprecation in gradle.properties, and Kotlin
 * allWarningsAsErrors when a kotlinOptions block is found. Upstream
 * Tauri mobile Kotlin/Java deprecations (registry sources, not this
 * repo) are the documented last-resort case: they reopen on the
 * next Tauri version bump that fixes them upstream.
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

// ── Gradle warnings-as-errors config ────────────────────────────────────
const androidRoot = path.join(repoRoot, 'src-tauri', 'gen', 'android');
const gradlePropsPath = path.join(androidRoot, 'gradle.properties');
const GRADLE_PROPS = [
  'android.sync.suppressAgpWarnings=JAVA_COMPILE_DEPRECATED_SOURCE_TARGET',
  'android.javaCompile.suppressSourceTargetDeprecationWarning=true',
];
if (fs.existsSync(gradlePropsPath)) {
  let props = fs.readFileSync(gradlePropsPath, 'utf8');
  for (const line of GRADLE_PROPS) {
    if (!props.includes(line.split('=')[0])) {
      props += (props.endsWith('\n') ? '' : '\n') + line + '\n';
      console.log('gradle.properties patched: ' + line);
    }
  }
  fs.writeFileSync(gradlePropsPath, props);
} else {
  console.log('gradle.properties not found — skipping AGP warning config');
}

for (const name of ['build.gradle.kts', 'build.gradle']) {
  const buildPath = path.join(androidRoot, 'app', name);
  if (!fs.existsSync(buildPath)) continue;
  let gradle = fs.readFileSync(buildPath, 'utf8');
  const before = gradle;
  // Java 8 source/target is obsolete under JDK 21 (AGP deprecation flood).
  // Kotlin jvmTarget must move with Java or AGP fails the build on
  // inconsistent JVM-target compatibility (17 vs 1.8, lab-verified).
  gradle = gradle
    .replace(/JavaVersion\.VERSION_1_8/g, 'JavaVersion.VERSION_17')
    .replace(/sourceCompatibility\s*=\s*['"]1\.8['"]/g, "sourceCompatibility = '17'")
    .replace(/targetCompatibility\s*=\s*['"]1\.8['"]/g, "targetCompatibility = '17'")
    .replace(/JvmTarget\.JVM_1_8/g, 'JvmTarget.JVM_17')
    .replace(/jvmTarget\s*=\s*['"]1\.8['"]/g, "jvmTarget = '17'");
  // Kotlin warnings as errors where the generated DSL exposes kotlinOptions.
  if (/kotlinOptions\s*\{/.test(gradle) && !gradle.includes('allWarningsAsErrors')) {
    gradle = gradle.replace(/kotlinOptions\s*\{/, (m) => m + '\n        allWarningsAsErrors = true');
    console.log('build file patched: kotlin allWarningsAsErrors = true');
  }
  if (gradle !== before) {
    fs.writeFileSync(buildPath, gradle);
    console.log('build file patched: ' + name + ' (Java 17 source/target)');
  }
  break;
}

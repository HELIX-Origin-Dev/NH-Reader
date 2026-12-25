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
// AGP warnings from the generated template, suppressed via the keys
// each warning itself names (comma-merged, idempotent):
// - JAVA_COMPILE_DEPRECATED_SOURCE_TARGET: JDK 21 vs source/target 8
//   (our Java 17 bump below removes most; AGP still warns somewhere).
// - UNSUPPORTED_PROJECT_OPTION_USE: template deliberately sets
//   android.proguard.failOnMissingFiles=false (missing
//   consumer-rules.pro workaround), android.builtInKotlin=false and
//   android.newDsl=false (Gradle 9 compatibility shims, "remove in
//   v3" per the template) — all deprecated options in AGP 9.
// - DEPRECATED_DSL: legacy variant APIs (applicationVariants etc.)
//   re-enabled by android.newDsl=false above.
// Kotlin `android {}`-accessor deprecation warnings in Tauri/plugin
// LIBRARY build scripts (cargo registry sources) and generated
// RustWebView.kt are upstream-owned: documented last-resort case
// (cannot fix registry code from here; reopens when Tauri moves
// its template to the new DSL). Rust workspace warnings stay hard
// errors via -D warnings in the build lanes.
const SUPPRESS_KEYS = [
  'JAVA_COMPILE_DEPRECATED_SOURCE_TARGET',
  'UNSUPPORTED_PROJECT_OPTION_USE',
  'DEPRECATED_DSL',
];
if (fs.existsSync(gradlePropsPath)) {
  let props = fs.readFileSync(gradlePropsPath, 'utf8');
  const parseKey = (key) => {
    const m = props.match(new RegExp('^' + key + '=(.*)$', 'm'));
    return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : null;
  };
  const setKey = (key, tokens) => {
    const line = key + '=' + tokens.join(',');
    if (parseKey(key)) props = props.replace(new RegExp('^' + key + '=.*$', 'm'), line);
    else props += (props.endsWith('\n') ? '' : '\n') + line + '\n';
  };
  const merged = [...new Set([...(parseKey('android.sync.suppressAgpWarnings') || []), ...SUPPRESS_KEYS])];
  setKey('android.sync.suppressAgpWarnings', merged);
  if (!parseKey('android.javaCompile.suppressSourceTargetDeprecationWarning')) {
    setKey('android.javaCompile.suppressSourceTargetDeprecationWarning', ['true']);
  }
  fs.writeFileSync(gradlePropsPath, props);
  console.log('gradle.properties patched: suppressAgpWarnings=' + merged.join(','));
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

// ── Holiday launcher-icon aliases (runtime icon switching) ─────────
// Declares one activity-alias per icon variant on the launcher
// activity (AliasDefault enabled in manifest; the rest disabled).
// platform/mobile.rs `apply_launcher_icon` enables exactly one at
// runtime via PackageManager.setComponentEnabledSetting. Idempotent.
{
  let axml = fs.readFileSync(manifestPath, 'utf8');
  const alias = (name, enabled, icon) =>
    `        <activity-alias\n` +
    `            android:name=".${name}"\n` +
    `            android:enabled="${enabled}"\n` +
    `            android:exported="true"\n` +
    (icon ? `            android:icon="@mipmap/${icon}"\n` : '') +
    `            android:targetActivity=".MainActivity">\n` +
    `            <intent-filter>\n` +
    `                <action android:name="android.intent.action.MAIN" />\n` +
    `                <category android:name="android.intent.category.LAUNCHER" />\n` +
    `            </intent-filter>\n` +
    `        </activity-alias>\n`;
  if (!axml.includes('AliasChristmas')) {
    const act = axml.match(/<activity\b[^>]*android:name="\.MainActivity"[\s\S]*?<\/activity>/);
    if (!act) throw new Error('MainActivity element not found for alias patching');
    let block = act[0];
    // Move the MAIN/LAUNCHER intent-filter from the activity to the
    // aliases (aliases carry it; the activity keeps exported/explicit).
    const filterRe = /<intent-filter>[\s\S]*?android\.intent\.action\.MAIN[\s\S]*?<\/intent-filter>/;
    if (!filterRe.test(block)) throw new Error('MAIN intent-filter not found on MainActivity');
    block = block.replace(filterRe, '');
    axml = axml.slice(0, act.index) + block + axml.slice(act.index + act[0].length);
    const aliases =
      alias('AliasDefault', 'true', null) +
      alias('AliasDefaultClone', 'false', null) +
      alias('AliasChristmas', 'false', 'ic_launcher_christmas') +
      alias('AliasNewYear', 'false', 'ic_launcher_newyear') +
      alias('AliasHalloween', 'false', 'ic_launcher_halloween');
    const at = axml.indexOf('</application>');
    if (at < 0) throw new Error('</application> not found for alias insertion');
    axml = axml.slice(0, at) + aliases + axml.slice(at);
    fs.writeFileSync(manifestPath, axml);
    console.log('manifest patched: holiday icon activity-aliases');
  } else if (!axml.includes('AliasHalloween')) {
    const at = axml.indexOf('</application>');
    if (at < 0) throw new Error('</application> not found for AliasHalloween insertion');
    axml = axml.slice(0, at) + alias('AliasHalloween', 'false', 'ic_launcher_halloween') + axml.slice(at);
    fs.writeFileSync(manifestPath, axml);
    console.log('manifest patched: AliasHalloween added');
  } else {
    console.log('manifest aliases already present');
  }
  // Copy pre-generated variant mipmaps into the generated project.
  const srcRoot = path.join(repoRoot, 'src-tauri', 'icons', 'holiday', 'android');
  const resRoot = path.join(repoRoot, 'src-tauri', 'gen', 'android', 'app', 'src', 'main', 'res');
  if (fs.existsSync(srcRoot)) {
    for (const density of fs.readdirSync(srcRoot)) {
      const srcDir = path.join(srcRoot, density);
      if (!fs.statSync(srcDir).isDirectory()) continue;
      const dstDir = path.join(resRoot, density);
      fs.mkdirSync(dstDir, { recursive: true });
      for (const f of fs.readdirSync(srcDir)) {
        fs.copyFileSync(path.join(srcDir, f), path.join(dstDir, f));
      }
    }
    console.log('manifest patched: holiday mipmap icons copied');
  }
}

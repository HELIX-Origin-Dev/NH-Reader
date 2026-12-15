/**
 * Minimal INI reader for lane defaults (`tests/test.ini`).
 *
 * Deliberately tiny: `key=value` lines, `#`/`;` comments, `[section]`
 * headers are accepted and flattened (keys are unique across sections by
 * convention). No interpolation, no quoting — lane defaults are simple
 * scalars (ports, ids, timeouts) that CLI flags override.
 */
export function parseIni(text) {
  const out = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';') || line.startsWith('[')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

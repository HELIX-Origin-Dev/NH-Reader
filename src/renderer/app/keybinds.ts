/**
 * App keybinding engine: every keyboard/controller action in the app
 * is a registered binding (scope + built-in default chords: primary
 * keyboard slot, alt controller slot), dispatched through here.
 * Bindings are NOT user-remappable (user direction 2026-12-21):
 * Settings → Accessibility → Keyboard shortcuts only displays them.
 * Chord format is normalized ("ctrl+shift+k", "Tab", "ArrowDown",
 * "Space", "pad:5"); letters are case-folded (Shift+a and a are the
 * same chord).
 */
import type { MessageKey } from '../i18n';

export type KeybindScope = 'ghost' | 'reader' | 'global';

export interface KeybindDef {
  id: string;
  scope: KeybindScope;
  labelKey: MessageKey;
  /** Primary slot: keyboard chords. */
  defaults: string[];
  /** Alt slot: controller (gamepad) tokens. Empty = keyboard-only binding. */
  padDefaults: string[];
}

export const KEYBINDS: KeybindDef[] = [
  // Ghost-completion fields (search + blacklist): Tab ONLY accepts.
  // Alt slot = controller: A accepts, B dismisses, D-pad/stick cycles.
  { id: 'ghost.accept', scope: 'ghost', labelKey: 'keybinds.ghostAccept', defaults: ['Tab'], padDefaults: ['pad:0'] },
  { id: 'ghost.cycleNext', scope: 'ghost', labelKey: 'keybinds.ghostCycleNext', defaults: ['ArrowDown'], padDefaults: ['pad:13', 'pad:axis1D'] },
  { id: 'ghost.cyclePrev', scope: 'ghost', labelKey: 'keybinds.ghostCyclePrev', defaults: ['ArrowUp'], padDefaults: ['pad:12', 'pad:axis1U'] },
  { id: 'ghost.confirm', scope: 'ghost', labelKey: 'keybinds.ghostConfirm', defaults: ['Enter'], padDefaults: [] },
  { id: 'ghost.dismiss', scope: 'ghost', labelKey: 'keybinds.ghostDismiss', defaults: ['Escape'], padDefaults: ['pad:1'] },
  // Reader.
  { id: 'reader.nextPage', scope: 'reader', labelKey: 'keybinds.readerNext', defaults: ['ArrowRight', 'd', 'Space', 'PageDown'], padDefaults: ['pad:5', 'pad:15', 'pad:axis0R'] },
  { id: 'reader.prevPage', scope: 'reader', labelKey: 'keybinds.readerPrev', defaults: ['ArrowLeft', 'a', 'PageUp'], padDefaults: ['pad:4', 'pad:14', 'pad:axis0L'] },
  { id: 'reader.firstPage', scope: 'reader', labelKey: 'keybinds.readerFirst', defaults: ['Home'], padDefaults: ['pad:2'] },
  { id: 'reader.lastPage', scope: 'reader', labelKey: 'keybinds.readerLast', defaults: ['End'], padDefaults: ['pad:3'] },
  { id: 'reader.modeSingle', scope: 'reader', labelKey: 'keybinds.readerModeSingle', defaults: ['1'], padDefaults: [] },
  { id: 'reader.modeDouble', scope: 'reader', labelKey: 'keybinds.readerModeDouble', defaults: ['2'], padDefaults: [] },
  { id: 'reader.modeWebtoon', scope: 'reader', labelKey: 'keybinds.readerModeWebtoon', defaults: ['3'], padDefaults: [] },
  { id: 'reader.fullscreen', scope: 'reader', labelKey: 'keybinds.readerFullscreen', defaults: ['f'], padDefaults: ['pad:10'] },
  { id: 'reader.exit', scope: 'reader', labelKey: 'keybinds.readerExit', defaults: ['Escape'], padDefaults: ['pad:1'] },
  // Everywhere (modified chords, safe while typing).
  { id: 'global.navDashboard', scope: 'global', labelKey: 'keybinds.navDashboard', defaults: ['ctrl+1'], padDefaults: [] },
  { id: 'global.navDiscover', scope: 'global', labelKey: 'keybinds.navDiscover', defaults: ['ctrl+2'], padDefaults: [] },
  { id: 'global.navLibrary', scope: 'global', labelKey: 'keybinds.navLibrary', defaults: ['ctrl+3'], padDefaults: [] },
  { id: 'global.navDownloads', scope: 'global', labelKey: 'keybinds.navDownloads', defaults: ['ctrl+4'], padDefaults: [] },
  { id: 'global.navSettings', scope: 'global', labelKey: 'keybinds.navSettings', defaults: ['ctrl+5'], padDefaults: [] },
  { id: 'global.back', scope: 'global', labelKey: 'keybinds.back', defaults: ['alt+ArrowLeft'], padDefaults: ['pad:1'] },
];

export interface KeyEventLike {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

function normalizeKeyName(key: string): string | null {
  if (key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta') return null;
  if (key === ' ') return 'Space';
  if (/^[a-zA-Z]$/.test(key)) return key.toLowerCase();
  return key;
}

/** Normalized chord string for an event, or null for bare modifiers. */
export function chordFromEvent(e: KeyEventLike): string | null {
  const k = normalizeKeyName(e.key);
  if (!k) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey && !/^[a-z]$/.test(k)) parts.push('shift');
  if (e.metaKey) parts.push('meta');
  parts.push(k);
  return parts.join('+');
}

const DISPLAY_KEY: Record<string, string> = {
  Escape: 'Esc',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  Space: 'Space',
  ctrl: 'Ctrl',
  alt: 'Alt',
  shift: 'Shift',
  meta: 'Meta',
};

/** Plain-language chord for UI ("Ctrl + 1", "Tab", "Down", "RB"). */
export function formatChord(chord: string): string {
  if (chord.startsWith('pad:')) return formatPadToken(chord);
  return chord
    .split('+')
    .map((tok) => DISPLAY_KEY[tok] ?? (/^[a-z]$/.test(tok) ? tok.toUpperCase() : tok))
    .join(' + ');
}

/** Standard-mapping button names (Xbox / Switch Pro / generic D-input all report this layout). */
export const PAD_BUTTON_NAMES: Record<number, string> = {
  0: 'A',
  1: 'B',
  2: 'X',
  3: 'Y',
  4: 'LB',
  5: 'RB',
  6: 'LT',
  7: 'RT',
  8: 'Back',
  9: 'Start',
  10: 'Left stick click',
  11: 'Right stick click',
  12: 'D-pad up',
  13: 'D-pad down',
  14: 'D-pad left',
  15: 'D-pad right',
  16: 'Guide',
};

const PAD_AXIS_NAMES: Record<string, string> = {
  'pad:axis0L': 'Left stick left',
  'pad:axis0R': 'Left stick right',
  'pad:axis1U': 'Left stick up',
  'pad:axis1D': 'Left stick down',
  'pad:axis2L': 'Right stick left',
  'pad:axis2R': 'Right stick right',
  'pad:axis3U': 'Right stick up',
  'pad:axis3D': 'Right stick down',
};

export function formatPadToken(token: string): string {
  if (PAD_AXIS_NAMES[token]) return PAD_AXIS_NAMES[token];
  const idx = Number(token.slice(4));
  return PAD_BUTTON_NAMES[idx] ?? `Button ${idx + 1}`;
}

/** Effective keyboard chords (primary slot): the built-in defaults. */
export function resolvedKeyboardChords(def: KeybindDef): string[] {
  return def.defaults;
}

/** Effective controller tokens (alt slot): the built-in defaults. */
export function resolvedPadChords(def: KeybindDef): string[] {
  return def.padDefaults;
}

/** Binding id matched by an event in a scope (built-in defaults), or null. */
export function matchKeybind(e: KeyEventLike, scope: KeybindScope): string | null {
  const chord = chordFromEvent(e);
  if (!chord) return null;
  for (const def of KEYBINDS) {
    if (def.scope !== scope) continue;
    if (def.defaults.includes(chord)) return def.id;
  }
  return null;
}

// ── Gamepads (Xbox / Switch Pro / generic, standard mapping) ─────────────

/** Binding id matched by a pad token (`pad:<index>` / `pad:axis<N><dir>`) in a scope (alt slot, built-in defaults). */
export function matchGamepad(scope: KeybindScope, token: string): string | null {
  for (const def of KEYBINDS) {
    if (def.scope !== scope) continue;
    if (def.padDefaults.includes(token)) return def.id;
  }
  return null;
}

export interface GamepadWatcherOptions {
  getScopes: () => KeybindScope[];
  onBinding: (bindingId: string, scope: KeybindScope, token: string) => void;
}

const AXIS_THRESHOLD = 0.5;
const AXIS_TOKENS: Record<number, { neg: string; pos: string }> = {
  0: { neg: 'pad:axis0L', pos: 'pad:axis0R' },
  1: { neg: 'pad:axis1U', pos: 'pad:axis1D' },
  2: { neg: 'pad:axis2L', pos: 'pad:axis2R' },
  3: { neg: 'pad:axis3U', pos: 'pad:axis3D' },
};

/**
 * Polls the first connected gamepad (rAF, edge-detected buttons +
 * stick directions past the deadzone) and dispatches matched
 * bindings through the active scope stack. Starts on
 * `gamepadconnected` (or immediately if a pad is already present)
 * and stops when no pad remains. Returns a stop function.
 */
export function startGamepadWatcher(opts: GamepadWatcherOptions): () => void {
  let raf = 0;
  let running = false;
  let prevButtons = new Set<number>();
  let prevAxes = new Set<string>();

  const poll = () => {
    if (!running) return;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads.find((p): p is Gamepad => !!p);
    if (!gp) {
      running = false;
      prevButtons = new Set();
      prevAxes = new Set();
      return;
    }
    const pressed = new Set<number>();
    const tokens: string[] = [];
    gp.buttons.forEach((btn, i) => {
      if (btn.pressed) {
        pressed.add(i);
        if (!prevButtons.has(i)) tokens.push(`pad:${i}`);
      }
    });
    const axisTokens = new Set<string>();
    for (const [idxStr, dirs] of Object.entries(AXIS_TOKENS)) {
      const v = gp.axes[Number(idxStr)] ?? 0;
      if (v < -AXIS_THRESHOLD) axisTokens.add(dirs.neg);
      else if (v > AXIS_THRESHOLD) axisTokens.add(dirs.pos);
    }
    for (const t of axisTokens) {
      if (!prevAxes.has(t)) tokens.push(t);
    }
    prevButtons = pressed;
    prevAxes = axisTokens;
    for (const token of tokens) {
      for (const scope of opts.getScopes()) {
        const id = matchGamepad(scope, token);
        if (id) {
          opts.onBinding(id, scope, token);
          break;
        }
      }
    }
    raf = requestAnimationFrame(poll);
  };

  const start = () => {
    if (running) return;
    running = true;
    raf = requestAnimationFrame(poll);
  };
  const onConnected = () => start();
  window.addEventListener('gamepadconnected', onConnected);
  if (navigator.getGamepads?.().some(Boolean)) start();

  return () => {
    running = false;
    cancelAnimationFrame(raf);
    window.removeEventListener('gamepadconnected', onConnected);
  };
}

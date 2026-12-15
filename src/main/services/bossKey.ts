/**
 * Boss key — a hotkey that instantly hides the app behind a neutral screen.
 *
 * The main process owns the hotkey (Electron's `globalShortcut` is the only
 * way to catch a key while the app is unfocused); the renderer owns what
 * "hidden" looks like. This service is deliberately ignorant of both: it is
 * given a registrar and a trigger callback, so the rules — re-register on
 * change, empty means disabled, never leak registrations — are testable
 * without Electron.
 */
export interface HotkeyRegistrar {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export class BossKeyService {
  private readonly registrar: HotkeyRegistrar;
  private readonly onTrigger: () => void;
  private current: string | null = null;

  constructor(registrar: HotkeyRegistrar, onTrigger: () => void) {
    this.registrar = registrar;
    this.onTrigger = onTrigger;
  }

  /**
   * Apply a new accelerator (from settings). Replaces any previous
   * registration; an empty string disables the feature. Returns false when
   * the accelerator is invalid or already taken by another application.
   */
  apply(accelerator: string): boolean {
    const clean = accelerator.trim();
    if (this.current === clean) return true;

    if (this.current) {
      this.registrar.unregister(this.current);
      this.current = null;
    }
    if (!clean) return true;

    const ok = this.registrar.register(clean, this.onTrigger);
    if (ok) this.current = clean;
    return ok;
  }

  /** The accelerator currently held, or null when disabled. */
  active(): string | null {
    return this.current;
  }

  /** Release everything — called on quit. */
  dispose(): void {
    if (this.current) {
      this.registrar.unregister(this.current);
      this.current = null;
    }
  }
}

/**
 * Window-control ownership per OS.
 *
 * The decision itself is made by the main-process platform adapter
 * (`windowChrome()` — macOS native traffic lights, KDE server
 * decorations, frameless-custom elsewhere) and reported to the renderer
 * via `app.getInfo().windowControls`. This helper only maps that report
 * (plus the platform id) to what the shell should render:
 *
 * - `native`: the OS/WM draws the buttons — render none. On macOS the
 *   main process uses `titleBarStyle: 'hiddenInset'`; recreating traffic
 *   lights here would override the platform convention.
 * - `custom`: frameless window — the renderer draws compact controls
 *   flush right in minimize → maximize → close order (close at the
 *   extreme corner, like native caption buttons).
 */
export type WindowControlAction = 'minimize' | 'maximize' | 'close';

export type WindowControlLayout =
  | { kind: 'native' }
  | { kind: 'custom'; side: 'right'; order: WindowControlAction[] };

export function windowControlLayout(
  platform: string | undefined | null,
  controlsHint?: 'native' | 'custom' | undefined
): WindowControlLayout {
  if (platform === 'darwin' || controlsHint === 'native') return { kind: 'native' };
  return { kind: 'custom', side: 'right', order: ['minimize', 'maximize', 'close'] };
}

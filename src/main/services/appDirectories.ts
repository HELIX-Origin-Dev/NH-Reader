/**
 * Application directory layout.
 *
 * This is a thin facade over the platform adapter — the per-OS rules live in
 * `src/main/platform/`. Kept as its own module so callers that only need paths
 * do not have to know about the wider platform surface, and so existing call
 * sites stay stable while the OS-specific logic is owned in one place.
 */
import { getPlatform } from '../platform';
import type { AppDirectories } from '../platform';

export type { AppDirectories };

export const ORG_NAME = 'HELIX Origin';
export const APP_NAME = 'NH Reader';

/**
 * Resolve the directory layout for the current platform.
 *
 * @param rootOverride Replace the platform-derived base entirely. Tests use
 *   this to point at a temp directory instead of the user's real profile.
 */
export function getAppDirectories(rootOverride?: string): AppDirectories {
  return getPlatform().directories(rootOverride);
}

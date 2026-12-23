import { useEffect, useState } from 'react';

/**
 * Signed-in state for content gating: `null` while the initial auth
 * state is loading (callers treat null as "not locked yet" to avoid a
 * flash of locked content for signed-in users), then true/false from
 * `auth.getState()` kept live via `authChanged` pushes.
 */
export function useSignedIn(): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.auth
      .getState()
      .then((state) => {
        if (!cancelled) setSignedIn(state.isAuthenticated);
      })
      .catch(() => {});
    const off = desktop.on.authChanged((state) => setSignedIn(state.isAuthenticated));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  return signedIn;
}

/**
 * React subscription for the hash router. The parsing itself is pure — see
 * `route.ts`. This file only tracks `location.hash` and provides navigation.
 */
import { useEffect, useState } from 'react';
import { parseRoute, routeToHash, type Route } from './route';

export function navigate(route: Route): void {
  const target = routeToHash(route);
  if (window.location.hash !== target) window.location.hash = target;
}

/**
 * Update the route without growing the history stack — page turns use this
 * so Back exits the reader instead of walking every page the user read.
 * `replaceState` does not fire `hashchange`, so notify listeners manually.
 */
export function navigateReplace(route: Route): void {
  const target = routeToHash(route);
  if (window.location.hash === target) return;
  history.replaceState(null, '', target);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** The current route, kept in sync with `location.hash`. */
export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return route;
}

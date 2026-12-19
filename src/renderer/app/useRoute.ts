/**
 * Owned history-stack router synced to `location.hash`.
 *
 * Keeping the navigation stack in JS and reflecting it to the URL with
 * `history.replaceState` prevents `window.history.back()` loops (such as
 * Gallery → Reader → "Back to gallery" pushing another Gallery entry and
 * bouncing back into Reader on Titlebar Back). External `hashchange`
 * mutations (deep links, devtools, automated smoke tests) are still
 * honoured and synced into the stack.
 */
import { useEffect, useState } from 'react';
import { parseRoute, routeToHash, type Route } from './route';

type Listener = () => void;
type RouteChangeListener = (outgoingHash: string, incomingHash: string) => void;

const listeners = new Set<Listener>();
const routeChangeListeners = new Set<RouteChangeListener>();
let historyStack: string[] = [routeToHash(parseRoute(window.location.hash))];

function notify(outgoing: string, incoming: string): void {
  if (outgoing !== incoming) {
    for (const cb of routeChangeListeners) cb(outgoing, incoming);
  }
  for (const listener of listeners) listener();
}

function syncHash(target: string): void {
  if (window.location.hash !== target) {
    history.replaceState(null, '', target);
  }
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Subscribe synchronously to route transitions before React re-renders
 * (used by scroll memory to capture the outgoing page's unclamped scrollTop).
 */
export function onRouteChange(listener: RouteChangeListener): () => void {
  routeChangeListeners.add(listener);
  return () => {
    routeChangeListeners.delete(listener);
  };
}

// Keep external hash changes (e.g. window.location.hash = '#/...') working.
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    const next = routeToHash(parseRoute(window.location.hash));
    const top = historyStack[historyStack.length - 1];
    if (next === top) return;
    historyStack = [...historyStack, next];
    notify(top, next);
  });
}

export function navigate(route: Route): void {
  const target = routeToHash(route);
  const top = historyStack[historyStack.length - 1];
  if (top === target) return;
  historyStack = [...historyStack, target];
  syncHash(target);
  notify(top, target);
}

/**
 * Update the current route without growing the history stack — page turns
 * use this so Back exits the reader instead of walking every page read.
 */
export function navigateReplace(route: Route): void {
  const target = routeToHash(route);
  const top = historyStack[historyStack.length - 1];
  if (top === target) return;
  historyStack = [...historyStack.slice(0, -1), target];
  syncHash(target);
  notify(top, target);
}

/** Pop one entry off the navigation stack. No-op at the root entry. */
export function goBack(): void {
  if (historyStack.length <= 1) return;
  const top = historyStack[historyStack.length - 1];
  historyStack = historyStack.slice(0, -1);
  const next = historyStack[historyStack.length - 1];
  syncHash(next);
  notify(top, next);
}

/**
 * Return to `target` without creating a Back-button loop:
 * if the previous stack entry is already `target`, pop back to it;
 * otherwise replace the current entry with `target`.
 */
export function navigateBackOrReplace(target: Route): void {
  const hash = routeToHash(target);
  if (historyStack.length > 1 && historyStack[historyStack.length - 2] === hash) {
    goBack();
    return;
  }
  navigateReplace(target);
}

export function canGoBack(): boolean {
  return historyStack.length > 1;
}

/** The current route, kept in sync with the owned history stack. */
export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(historyStack[historyStack.length - 1]));

  useEffect(() => {
    const sync = () => setRoute(parseRoute(historyStack[historyStack.length - 1]));
    return subscribe(sync);
  }, []);

  return route;
}

/** True when `goBack()` has a prior route to pop to. */
export function useCanGoBack(): boolean {
  const [canBack, setCanBack] = useState<boolean>(() => canGoBack());

  useEffect(() => {
    const sync = () => setCanBack(canGoBack());
    return subscribe(sync);
  }, []);

  return canBack;
}

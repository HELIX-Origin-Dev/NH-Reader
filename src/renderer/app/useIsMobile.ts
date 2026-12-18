/**
 * Reactive viewport/platform detector for mobile layout consolidation.
 *
 * Returns `true` on native Android (`data-platform="android"`) or any
 * narrow viewport (`<= 640px`), keeping desktop layouts unchanged.
 */
import { useEffect, useState } from 'react';

const MOBILE_QUERY = '(max-width: 640px)';

function computeIsMobile(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.platform === 'android') {
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia(MOBILE_QUERY).matches;
  }
  return false;
}

export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(computeIsMobile);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(computeIsMobile());
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return isMobile;
}

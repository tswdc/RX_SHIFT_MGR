import { DESKTOP_BREAKPOINT_PX } from '@rx/shared';
import { useSyncExternalStore } from 'react';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** ≥ 768px: sidebar, calendar grid and dialogs. Below: bottom nav, agenda list and drawers. */
export const useIsDesktop = (): boolean => useMediaQuery(`(min-width: ${DESKTOP_BREAKPOINT_PX}px)`);

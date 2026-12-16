import { useCallback, useSyncExternalStore } from "react";

/**
 * From this width the recipes page has room for its filters beside the
 * results. It is Tailwind's `xl` breakpoint.
 */
export const FILTERS_BESIDE_RESULTS_QUERY = "(min-width: 80rem)";

/**
 * True while the media query matches. Use it only where the structure of the
 * page changes with the width (a side panel or a dialog). A change of looks
 * alone belongs in a CSS breakpoint.
 */
export const useMediaQuery = (query: string): boolean => {
  const subscribe = useCallback(
    (notify: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
};

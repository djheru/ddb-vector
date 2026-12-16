import { vi } from "vitest";

/**
 * jsdom has no layout and no `matchMedia`. This stand-in answers every
 * `min-width` query with one value: true is a wide screen, false is a phone.
 * `setup.ts` starts each test on a wide screen.
 */
export const stubViewport = (wide: boolean): void => {
  window.matchMedia = vi.fn((query: string): MediaQueryList => {
    const list = {
      matches: query.includes("min-width") ? wide : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    };
    return list as unknown as MediaQueryList;
  });
};

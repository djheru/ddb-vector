import { vi } from "vitest";
import type { Mock } from "vitest";

export interface FakeWakeLock {
  readonly request: Mock<(type?: WakeLockType) => Promise<WakeLockSentinel>>;
  /** Every lock that the page was given, oldest first. */
  readonly sentinels: WakeLockSentinel[];
}

const createSentinel = (): WakeLockSentinel => {
  const sentinel = Object.assign(new EventTarget(), {
    type: "screen" as const,
    onrelease: null,
    released: false,
    release: async (): Promise<void> => {
      if (sentinel.released) return;
      sentinel.released = true;
      sentinel.dispatchEvent(new Event("release"));
    },
  });
  return sentinel;
};

/** jsdom has no Screen Wake Lock API. This gives `navigator` one that a test can read. */
export const installWakeLock = (): FakeWakeLock => {
  const sentinels: WakeLockSentinel[] = [];
  const request = vi.fn(async (_type?: WakeLockType): Promise<WakeLockSentinel> => {
    const sentinel = createSentinel();
    sentinels.push(sentinel);
    return sentinel;
  });
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  return { request, sentinels };
};

export const removeWakeLock = (): void => {
  Reflect.deleteProperty(navigator, "wakeLock");
};

/** Changes what the page reads as its visibility, and tells the page. */
export const setPageVisibility = (state: DocumentVisibilityState): void => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

export const resetPageVisibility = (): void => {
  Reflect.deleteProperty(document, "visibilityState");
};

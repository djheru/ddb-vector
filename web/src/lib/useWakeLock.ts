import { useEffect, useState } from "react";

/**
 * `unsupported`: the browser has no Screen Wake Lock API.
 * `idle`: no lock is held (not asked for, not answered yet, or the page is hidden).
 * `held`: the screen stays on.
 * `refused`: the browser said no, for example in a power saving mode.
 */
export type WakeLockStatus = "unsupported" | "idle" | "held" | "refused";

const LOCK_TYPE = "screen";

const wakeLockOf = (): WakeLock | undefined =>
  typeof navigator !== "undefined" && "wakeLock" in navigator ? navigator.wakeLock : undefined;

/**
 * Keeps the screen on while `active` is true and the page is visible. The
 * browser takes the lock away from a hidden page, so the hook asks again each
 * time that the page becomes visible.
 */
export const useWakeLock = (active: boolean): WakeLockStatus => {
  const [status, setStatus] = useState<Exclude<WakeLockStatus, "unsupported">>("idle");

  useEffect(() => {
    const wakeLock = wakeLockOf();
    if (!active || !wakeLock) return;

    let sentinel: WakeLockSentinel | undefined;
    let asking = false;
    let stopped = false;

    const onRelease = (): void => {
      if (!stopped) setStatus("idle");
    };

    const acquire = async (): Promise<void> => {
      if (asking || document.visibilityState !== "visible") return;
      if (sentinel && !sentinel.released) return;
      asking = true;
      try {
        const lock = await wakeLock.request(LOCK_TYPE);
        if (stopped) {
          // The page left cook mode before the browser answered.
          await lock.release();
          return;
        }
        sentinel = lock;
        lock.addEventListener("release", onRelease);
        setStatus("held");
      } catch {
        if (!stopped) setStatus("refused");
      } finally {
        asking = false;
      }
    };

    const onVisibilityChange = (): void => void acquire();

    void acquire();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      // A release can fail only when the lock is already gone.
      void sentinel?.release().catch(() => undefined);
    };
  }, [active]);

  if (!wakeLockOf()) return "unsupported";
  return active ? status : "idle";
};

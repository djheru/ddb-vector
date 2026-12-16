import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { installWakeLock, removeWakeLock, resetPageVisibility, setPageVisibility } from "../test/wakeLock";
import { useWakeLock } from "./useWakeLock";

afterEach(() => {
  removeWakeLock();
  resetPageVisibility();
});

describe("useWakeLock", () => {
  it("says that a browser with no wake lock cannot keep the screen on", () => {
    const { result } = renderHook(() => useWakeLock(true));
    expect(result.current).toBe("unsupported");
  });

  it("asks for no lock while it is not active", () => {
    const wakeLock = installWakeLock();
    const { result } = renderHook(() => useWakeLock(false));
    expect(result.current).toBe("idle");
    expect(wakeLock.request).not.toHaveBeenCalled();
  });

  it("holds a screen lock while it is active", async () => {
    const wakeLock = installWakeLock();
    const { result } = renderHook(() => useWakeLock(true));
    await waitFor(() => expect(result.current).toBe("held"));
    expect(wakeLock.request).toHaveBeenCalledExactlyOnceWith("screen");
  });

  it("gives the lock back when it is no longer active", async () => {
    const wakeLock = installWakeLock();
    const { result, rerender } = renderHook(({ active }) => useWakeLock(active), {
      initialProps: { active: true },
    });
    await waitFor(() => expect(result.current).toBe("held"));

    rerender({ active: false });

    await waitFor(() => expect(wakeLock.sentinels[0]?.released).toBe(true));
    expect(result.current).toBe("idle");
  });

  it("gives the lock back when the page goes away", async () => {
    const wakeLock = installWakeLock();
    const { result, unmount } = renderHook(() => useWakeLock(true));
    await waitFor(() => expect(result.current).toBe("held"));

    unmount();

    await waitFor(() => expect(wakeLock.sentinels[0]?.released).toBe(true));
  });

  it("takes a new lock when the person comes back to the page", async () => {
    // The browser releases the lock of a hidden page by itself.
    const wakeLock = installWakeLock();
    const { result } = renderHook(() => useWakeLock(true));
    await waitFor(() => expect(result.current).toBe("held"));

    await act(async () => {
      setPageVisibility("hidden");
      await wakeLock.sentinels[0]?.release();
    });
    expect(result.current).toBe("idle");
    expect(wakeLock.request).toHaveBeenCalledOnce();

    act(() => setPageVisibility("visible"));

    await waitFor(() => expect(result.current).toBe("held"));
    expect(wakeLock.request).toHaveBeenCalledTimes(2);
  });

  it("asks for one lock only when the page says twice that it is visible", async () => {
    const wakeLock = installWakeLock();
    const { result } = renderHook(() => useWakeLock(true));
    act(() => setPageVisibility("visible"));
    await waitFor(() => expect(result.current).toBe("held"));
    act(() => setPageVisibility("visible"));
    expect(wakeLock.request).toHaveBeenCalledOnce();
  });

  it("says so when the browser refuses the lock", async () => {
    // For example in a power saving mode.
    const wakeLock = installWakeLock();
    wakeLock.request.mockRejectedValue(new DOMException("Not allowed", "NotAllowedError"));
    const { result } = renderHook(() => useWakeLock(true));
    await waitFor(() => expect(result.current).toBe("refused"));
  });

  it("gives back a lock that arrives after the page went away", async () => {
    const wakeLock = installWakeLock();
    const { unmount } = renderHook(() => useWakeLock(true));
    unmount();
    await waitFor(() => expect(wakeLock.sentinels[0]?.released).toBe(true));
  });
});

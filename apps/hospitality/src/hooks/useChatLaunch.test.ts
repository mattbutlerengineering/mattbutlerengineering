import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { launchChat, useChatLaunchListener, type ChatLaunchRequest } from "./useChatLaunch.js";

describe("useChatLaunch", () => {
  it("does nothing when no listener is registered", () => {
    expect(() => launchChat({ prompt: "p", contextLabel: "c" })).not.toThrow();
  });

  it("delivers each launch to the listener with a unique id", () => {
    const onLaunch = vi.fn();
    const { unmount } = renderHook(() => useChatLaunchListener(onLaunch));
    launchChat({ prompt: "p1", contextLabel: "c1" });
    launchChat({ prompt: "p2", contextLabel: "c2" });
    expect(onLaunch).toHaveBeenCalledTimes(2);
    const first = onLaunch.mock.calls[0]?.[0] as ChatLaunchRequest;
    const second = onLaunch.mock.calls[1]?.[0] as ChatLaunchRequest;
    expect(first.id).not.toBe(second.id);
    expect(first).toMatchObject({ prompt: "p1", contextLabel: "c1" });
    unmount();
  });

  it("stops delivering once its listener unmounts", () => {
    const onLaunch = vi.fn();
    const { unmount } = renderHook(() => useChatLaunchListener(onLaunch));
    unmount();
    launchChat({ prompt: "p", contextLabel: "c" });
    expect(onLaunch).not.toHaveBeenCalled();
  });

  it("keeps a newer listener active when an older one unmounts after it (takeover race)", () => {
    const onLaunchA = vi.fn();
    const onLaunchB = vi.fn();
    const hookA = renderHook(() => useChatLaunchListener(onLaunchA));
    const hookB = renderHook(() => useChatLaunchListener(onLaunchB));
    hookA.unmount();
    launchChat({ prompt: "p", contextLabel: "c" });
    expect(onLaunchA).not.toHaveBeenCalled();
    expect(onLaunchB).toHaveBeenCalledTimes(1);
    hookB.unmount();
  });
});

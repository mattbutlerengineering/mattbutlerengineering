import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { AvailabilityConfigChanges, AvailabilityConfigState } from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";

const saveConfig = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ availability: { saveConfig } }),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));

import { fixtureConfig } from "./resolved-day-fixtures.js";
import { useScheduleSave } from "./use-schedule-save.js";

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

const STATE: AvailabilityConfigState = { config: fixtureConfig(), version: 7, source: "rows" };
const CHANGES: AvailabilityConfigChanges = {
  upsert: {},
  remove: { scheduleServices: ["ss-lunch"] },
};

const problem = (code: string, extra: Record<string, unknown> = {}) =>
  new ApiClientError({
    type: "about:blank",
    title: code,
    status: code === "invalid-config" ? 422 : 409,
    detail: "Server said no.",
    code,
    ...extra,
  } as never);

const winning = (id: string) => ({
  id,
  actorId: "auth0|ana",
  at: "2026-10-25T22:42:00.000Z",
  kind: "config",
  summary: "Brunch added",
});

/** A hook whose first save lost a race the 409 described with `extra`. */
async function refused(extra: Record<string, unknown>) {
  const hook = renderHook(() => useScheduleSave(), { wrapper });
  saveConfig.mockRejectedValueOnce(problem("version-conflict", extra));
  await act(async () => {
    expect(await hook.result.current.save("venue-1", STATE, CHANGES, "keep")).toBeNull();
  });
  return hook;
}

describe("useScheduleSave", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveConfig.mockResolvedValue({ version: 9, changeId: "chg" });
  });

  it("keeps what the 409 said: the winning change, the changes since and the version", async () => {
    const changesSince = { total: 1, changes: [winning("chg-8")] };
    const { result } = await refused({
      currentVersion: 8,
      winningChange: winning("chg-8"),
      changesSince,
    });
    expect(saveConfig.mock.calls[0]![1].expectedVersion).toBe(7);
    // A refused save still reloads, through the saver.
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.current.conflicted).toBe(true);
    expect(result.current.conflict).toEqual({
      winningChange: winning("chg-8"),
      changesSince,
      currentVersion: 8,
    });
  });

  it("clearConflict forgets the conflict and its message", async () => {
    const { result } = await refused({ currentVersion: 8 });
    act(() => result.current.clearConflict());
    expect(result.current.conflict).toBeNull();
    expect(result.current.failure).toEqual([]);
  });

  it("has no overwrite: no form reaches one, and the saver owns Overwrite", () => {
    const { result } = renderHook(() => useScheduleSave(), { wrapper });
    expect("overwrite" in result.current).toBe(false);
  });

  it("never shows a server issue message on an invalid-config refusal (ADR-057 rule 5)", async () => {
    const hook = renderHook(() => useScheduleSave(), { wrapper });
    saveConfig.mockRejectedValueOnce(
      problem("invalid-config", {
        issues: [{ path: "a.b", code: "overlap", message: "Overlaps lunch (server)" }],
      })
    );
    await act(async () => {
      expect(await hook.result.current.save("venue-1", STATE, CHANGES, "keep")).toBeNull();
    });
    expect(hook.result.current.failure).toHaveLength(1);
    expect(hook.result.current.failure.join(" ")).not.toContain("Overlaps lunch");
  });
});

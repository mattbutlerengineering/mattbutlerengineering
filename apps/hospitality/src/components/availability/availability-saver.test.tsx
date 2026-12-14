import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ApiClientError } from "@mbe/api-client";
import type { AvailabilityConfigChanges, AvailabilityConfigState } from "@mbe/types";

const saveConfig = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ availability: { saveConfig } }),
}));
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));

import { fixtureConfig } from "./resolved-day-fixtures.js";
import { useReloadHold } from "./use-reload-hold.js";
import { defaultT } from "../../i18n/default-t.js";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import {
  refusalSentence,
  saveRefusalOf,
  useAvailabilitySaver,
  usePinnedBase,
  type SaveRequest,
} from "./availability-saver.js";

const CHANGES: AvailabilityConfigChanges = { upsert: {}, remove: { scheduleServices: ["x"] } };
const REQUEST: SaveRequest = { changes: CHANGES, baseVersion: 7 };
const stateAt = (version: number): AvailabilityConfigState => ({
  config: fixtureConfig(),
  version,
  source: "rows",
});

const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  new ApiClientError({
    type: "about:blank",
    title: code,
    status,
    detail: "Server said no.",
    code,
    ...extra,
  } as never);

const winning = {
  id: "chg-1",
  actorId: "auth0|ana",
  at: "2026-10-25T22:42:00.000Z",
  kind: "config",
  summary: "Brunch added",
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

function setup(
  offerUndo?: (title: string, saved: { version: number; changeId: string }) => void,
  venueId = "venue-1"
) {
  return renderHook(() => useAvailabilitySaver(venueId, offerUndo ? { offerUndo } : undefined), {
    wrapper,
  });
}

describe("useAvailabilitySaver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveConfig.mockResolvedValue({ version: 9, changeId: "chg-9" });
  });

  it("sends the changes against the base version and resolves saved", async () => {
    const { result } = setup();
    let out;
    await act(async () => {
      out = await result.current.save({ ...REQUEST, scopeConflicts: "replace" });
    });
    expect(saveConfig).toHaveBeenCalledWith("venue-1", {
      expectedVersion: 7,
      changes: CHANGES,
      scopeConflicts: "replace",
    });
    expect(out).toEqual({ kind: "saved", saved: { version: 9, changeId: "chg-9" } });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("saves against the venue a request names, over the one the hook was given", async () => {
    const { result } = setup(undefined, "venue-1");
    await act(async () => {
      await result.current.save({ ...REQUEST, venueId: "venue-2" });
    });
    expect(saveConfig.mock.calls[0]![0]).toBe("venue-2");
  });

  it("maps a 409 with its winning change, version and changes since", async () => {
    saveConfig.mockRejectedValueOnce(
      problem(409, "version-conflict", { winningChange: winning, currentVersion: 8 })
    );
    const { result } = setup();
    let out;
    await act(async () => {
      out = await result.current.save(REQUEST);
    });
    expect(out).toEqual({
      kind: "version_conflict",
      winningChange: winning,
      currentVersion: 8,
    });
  });

  it("maps a 409 from an older server (no version) to a null currentVersion", async () => {
    saveConfig.mockRejectedValueOnce(problem(409, "version-conflict"));
    const { result } = setup();
    let out;
    await act(async () => {
      out = await result.current.save(REQUEST);
    });
    expect(out).toEqual({ kind: "version_conflict", winningChange: null, currentVersion: null });
  });

  it("maps a 422 to invalid with its issues", async () => {
    const issues = [{ path: "a.b", code: "overlap", message: "Overlaps lunch" }];
    saveConfig.mockRejectedValueOnce(problem(422, "invalid-config", { issues }));
    const { result } = setup();
    let out;
    await act(async () => {
      out = await result.current.save(REQUEST);
    });
    expect(out).toEqual({ kind: "invalid", issues });
  });

  it("maps stranded bookings to their reservations", async () => {
    const reservations = [
      { id: "r1", startTime: "19:00", partySize: 4, reason: "closed" as const },
    ];
    saveConfig.mockRejectedValueOnce(problem(409, "stranded-bookings", { reservations }));
    const { result } = setup();
    let out;
    await act(async () => {
      out = await result.current.save(REQUEST);
    });
    expect(out).toEqual({ kind: "stranded", reservations });
  });

  it("maps a 404 and a network error to failed with a detail", async () => {
    saveConfig.mockRejectedValueOnce(problem(404, "not-found"));
    saveConfig.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = setup();
    const outs: unknown[] = [];
    await act(async () => {
      outs.push(await result.current.save(REQUEST));
      outs.push(await result.current.save(REQUEST));
    });
    for (const out of outs) {
      expect(out).toMatchObject({ kind: "failed", detail: expect.any(String) });
    }
  });

  it("reloads on a version conflict and on nothing else", async () => {
    const { result } = setup();
    saveConfig.mockRejectedValueOnce(problem(422, "invalid-config", { issues: [] }));
    saveConfig.mockRejectedValueOnce(problem(409, "stranded-bookings", { reservations: [] }));
    saveConfig.mockRejectedValueOnce(new TypeError("boom"));
    await act(async () => {
      await result.current.save(REQUEST);
      await result.current.save(REQUEST);
      await result.current.save(REQUEST);
    });
    expect(refresh).not.toHaveBeenCalled();
    saveConfig.mockRejectedValueOnce(problem(409, "version-conflict", { currentVersion: 8 }));
    await act(async () => {
      await result.current.save(REQUEST);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("offers Undo only for a saved change with an undoTitle", async () => {
    const offerUndo = vi.fn();
    const { result } = setup(offerUndo);
    await act(async () => {
      await result.current.save(REQUEST);
    });
    expect(offerUndo).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.save({ ...REQUEST, undoTitle: "Hours changed" });
    });
    expect(offerUndo).toHaveBeenCalledWith("Hours changed", { version: 9, changeId: "chg-9" });
    saveConfig.mockRejectedValueOnce(problem(422, "invalid-config", { issues: [] }));
    await act(async () => {
      await result.current.save({ ...REQUEST, undoTitle: "Again" });
    });
    expect(offerUndo).toHaveBeenCalledTimes(1);
  });

  it("leaves own-save tracking alone for a refused save, and records a saved one", async () => {
    // Own-save tracking is module-level, so this test has a venue of its own.
    const hold = renderHook(() => useReloadHold("venue-tracking", 7));
    const { result } = setup(undefined, "venue-tracking");
    saveConfig.mockRejectedValueOnce(problem(409, "version-conflict", { currentVersion: 12 }));
    await act(async () => {
      await result.current.save(REQUEST);
    });
    expect(hold.result.current).toEqual({ behind: false, reloadDue: false });
    await act(async () => {
      await result.current.save(REQUEST);
    });
    expect(hold.result.current.reloadDue).toBe(true);
  });
});

describe("saveRefusalOf", () => {
  it("falls back to failed for an invalid-config with no issues", () => {
    expect(saveRefusalOf(problem(422, "invalid-config", { issues: [] }))).toMatchObject({
      kind: "failed",
    });
  });
});

describe("refusalSentence", () => {
  it("words an invalid-config refusal in house copy, never the server's issue messages", () => {
    const sentence = refusalSentence(
      {
        kind: "invalid",
        issues: [{ path: "a", code: "x", message: "services[0].start must precede end" }],
      },
      defaultT
    );
    expect(sentence).toBe(
      "Those availability settings don’t add up. Check the hours and dates, then try again."
    );
    expect(sentence).not.toContain("services[0]");
    expect(sentence).not.toMatch(/party size/i);
  });

  it("carries the invalid-config sentence in es-MX and fr-CA", () => {
    expect(esMX.availabilitySchedules.invalid).toBeTruthy();
    expect(frCA.availabilitySchedules.invalid).toBeTruthy();
  });
});

describe("usePinnedBase", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveConfig.mockResolvedValue({ version: 9, changeId: "chg-9" });
  });

  function pinned(initial: { state: AvailabilityConfigState; follow: boolean }) {
    return renderHook(
      (input: { state: AvailabilityConfigState; follow: boolean }) => {
        const saver = useAvailabilitySaver("venue-1");
        return usePinnedBase(saver, input);
      },
      { wrapper, initialProps: initial }
    );
  }

  it("pins the base at mount and saves against its version", async () => {
    const hook = pinned({ state: stateAt(7), follow: false });
    hook.rerender({ state: stateAt(8), follow: false });
    expect(hook.result.current.base.version).toBe(7);
    await act(async () => {
      await hook.result.current.save({ changes: CHANGES });
    });
    expect(saveConfig.mock.calls[0]![1]).toMatchObject({ expectedVersion: 7 });
  });

  it("follows reloads while follow is true", () => {
    const hook = pinned({ state: stateAt(7), follow: true });
    hook.rerender({ state: stateAt(8), follow: true });
    expect(hook.result.current.base.version).toBe(8);
  });

  it("holds the conflict, and latestLoaded waits for state.version >= currentVersion", async () => {
    saveConfig.mockRejectedValueOnce(
      problem(409, "version-conflict", { winningChange: winning, currentVersion: 9 })
    );
    const hook = pinned({ state: stateAt(7), follow: false });
    await act(async () => {
      await hook.result.current.save({ changes: CHANGES });
    });
    expect(hook.result.current.conflict).toMatchObject({ kind: "version_conflict" });
    // A reload that lacks the winner (8 < 9) is not the latest.
    hook.rerender({ state: stateAt(8), follow: false });
    expect(hook.result.current.latestLoaded).toBe(false);
    hook.rerender({ state: stateAt(9), follow: false });
    expect(hook.result.current.latestLoaded).toBe(true);
  });

  it("overwrite saves against the conflict's currentVersion", async () => {
    saveConfig.mockRejectedValueOnce(problem(409, "version-conflict", { currentVersion: 9 }));
    const hook = pinned({ state: stateAt(7), follow: false });
    await act(async () => {
      await hook.result.current.save({ changes: CHANGES });
    });
    await act(async () => {
      await hook.result.current.save({ changes: CHANGES }, { overwrite: true });
    });
    expect(saveConfig.mock.calls[1]![1]).toMatchObject({ expectedVersion: 9 });
    expect(hook.result.current.conflict).toBeNull();
  });

  it("settle rebases onto state and clears the conflict", async () => {
    saveConfig.mockRejectedValueOnce(problem(409, "version-conflict", { currentVersion: 9 }));
    const hook = pinned({ state: stateAt(7), follow: false });
    await act(async () => {
      await hook.result.current.save({ changes: CHANGES });
    });
    hook.rerender({ state: stateAt(9), follow: false });
    act(() => hook.result.current.settle());
    expect(hook.result.current.base.version).toBe(9);
    expect(hook.result.current.conflict).toBeNull();
  });
});

describe("usePinnedBase dismiss", () => {
  it("closes the review but keeps the pinned base", async () => {
    saveConfig.mockRejectedValueOnce(problem(409, "version-conflict", { currentVersion: 8 }));
    const hook = renderHook(
      ({ state }: { state: AvailabilityConfigState }) => {
        const saver = useAvailabilitySaver("venue-1");
        return usePinnedBase(saver, { state, follow: false });
      },
      { wrapper, initialProps: { state: stateAt(7) } }
    );
    await act(async () => {
      await hook.result.current.save({ changes: CHANGES });
    });
    expect(hook.result.current.conflict).not.toBeNull();
    hook.rerender({ state: stateAt(8) });
    act(() => hook.result.current.dismiss());
    expect(hook.result.current.conflict).toBeNull();
    expect(hook.result.current.base.version).toBe(7);
  });
});

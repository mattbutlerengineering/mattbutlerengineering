import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { AvailabilityConfigState } from "@mbe/types";

import { fixtureConfig } from "./resolved-day-fixtures.js";
import { useConflictReview } from "./use-conflict-review.js";

const stateAt = (version: number): AvailabilityConfigState => ({
  config: fixtureConfig(),
  version,
  source: "rows",
});

function review(initial: AvailabilityConfigState, currentVersion: number | null) {
  return renderHook(
    ({ state }: { state: AvailabilityConfigState }) =>
      useConflictReview({
        kind: "draft",
        state,
        scheduleId: undefined,
        services: [],
        name: null,
        conflicted: true,
        currentVersion,
        clearConflict: vi.fn(),
        apply: vi.fn(),
        startOver: vi.fn(),
        onGone: vi.fn(),
      }),
    { initialProps: { state: initial } }
  );
}

describe("useConflictReview base", () => {
  it("stays on the version the draft opened on while the config reloads", () => {
    const hook = review(stateAt(1), 3);
    hook.rerender({ state: stateAt(2) });
    expect(hook.result.current.baselineVersion).toBe(1);
  });

  it("is loaded only once state reaches the version the 409 named", () => {
    const hook = review(stateAt(1), 3);
    hook.rerender({ state: stateAt(2) });
    expect(hook.result.current.review?.loaded).toBe(false);
    hook.rerender({ state: stateAt(3) });
    expect(hook.result.current.review?.loaded).toBe(true);
  });

  it("falls back to any newer version when an older server named none", () => {
    const hook = review(stateAt(1), null);
    expect(hook.result.current.review?.loaded).toBe(false);
    hook.rerender({ state: stateAt(2) });
    expect(hook.result.current.review?.loaded).toBe(true);
  });
});

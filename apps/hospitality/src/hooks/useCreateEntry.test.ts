import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCreateEntry } from "./useCreateEntry.js";

describe("useCreateEntry", () => {
  it("starts closed and opens and closes the create overlay", () => {
    const { result } = renderHook(() => useCreateEntry());
    expect(result.current.open).toBe(false);

    act(() => result.current.openCreate());
    expect(result.current.open).toBe(true);

    act(() => result.current.closeCreate());
    expect(result.current.open).toBe(false);
  });
});

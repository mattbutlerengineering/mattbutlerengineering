import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useChatFocus, usePublishChatFocus } from "./useChatFocus.js";

describe("chat focus", () => {
  it("is empty until a page publishes one", () => {
    const { result } = renderHook(() => useChatFocus());

    expect(result.current).toBeUndefined();
  });

  it("shows the record the page has open, follows changes, and clears when the page unmounts", () => {
    const reader = renderHook(() => useChatFocus());
    const page = renderHook(
      ({ id, label }: { id: string | null; label?: string }) =>
        usePublishChatFocus(id ? { kind: "reservation", id, label } : undefined),
      { initialProps: { id: "res-1" as string | null, label: undefined as string | undefined } }
    );

    expect(reader.result.current).toEqual({ kind: "reservation", id: "res-1" });
    expect("label" in reader.result.current!).toBe(false);

    act(() => page.rerender({ id: "res-2", label: undefined }));
    expect(reader.result.current).toEqual({ kind: "reservation", id: "res-2" });

    act(() => page.rerender({ id: "res-2", label: "Table 4 · Pat" }));
    expect(reader.result.current).toEqual({
      kind: "reservation",
      id: "res-2",
      label: "Table 4 · Pat",
    });

    act(() => page.rerender({ id: "res-2", label: "Table 7 · Kim" }));
    expect(reader.result.current).toEqual({
      kind: "reservation",
      id: "res-2",
      label: "Table 7 · Kim",
    });

    act(() => page.rerender({ id: "res-2", label: "" }));
    expect(reader.result.current).toEqual({ kind: "reservation", id: "res-2" });
    expect("label" in reader.result.current!).toBe(false);

    act(() => page.rerender({ id: null, label: undefined }));
    expect(reader.result.current).toBeUndefined();

    act(() => page.rerender({ id: "res-3", label: undefined }));
    act(() => page.unmount());
    expect(reader.result.current).toBeUndefined();
  });
});

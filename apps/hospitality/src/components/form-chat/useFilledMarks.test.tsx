import { useState } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render } from "@testing-library/react";
import { useFilledMarks } from "./useFilledMarks.js";

type Draft = Record<string, string>;

interface Api {
  commit: (data: Draft, sideEffects?: Draft) => void;
  edit: (field: string, value: string) => void;
  reset: () => void;
  marks: ReturnType<typeof useFilledMarks>;
}

const ORIGINAL: Draft = { partySize: "2", tableId: "t1", startTime: "", guestName: "" };

/** A form whose state is a flat draft; `commit` is what an adapter's commit does to it. */
function mount(groupOf?: (field: string) => string): { api: () => Api } {
  let current!: Api;
  function Harness() {
    const [draft, setDraft] = useState<Draft>(ORIGINAL);
    const marks = useFilledMarks(draft, groupOf);
    current = {
      marks,
      commit: (data, sideEffects = {}) => {
        const before = draft;
        setDraft((d) => ({ ...d, ...data, ...sideEffects }));
        marks.noteCommit(before);
      },
      edit: (field, value) => setDraft((d) => ({ ...d, [field]: value })),
      reset: () => setDraft(ORIGINAL),
    };
    return null;
  }
  render(<Harness />);
  return { api: () => current };
}

afterEach(() => vi.useRealTimers());

describe("useFilledMarks", () => {
  it("marks a field a commit changed", () => {
    const { api } = mount();
    act(() => api().commit({ partySize: "6", startTime: "19:00" }));
    expect(api().marks.filledFields).toEqual(["partySize", "startTime"]);
    expect(api().marks.isFilled("partySize")).toBe(true);
    expect(api().marks.isFilled("guestName")).toBe(false);
    expect(api().marks.count).toBe(2);
  });

  it("marks a field the form re-picked after a party change, though the patch did not name it", () => {
    const { api } = mount();
    act(() => api().commit({ partySize: "6" }, { tableId: "t4" }));
    expect(api().marks.filledFields).toEqual(["partySize", "tableId"]);
  });

  it("counts the fields of one group once, though each stays marked", () => {
    const { api } = mount((field) => (field.startsWith("guest") ? "guest" : field));
    act(() => api().commit({ guestName: "Garcia", partySize: "6" }, { guestId: "g1" }));
    expect(api().marks.filledFields).toEqual(["partySize", "guestName", "guestId"]);
    expect(api().marks.count).toBe(2);
  });

  it("does not mark a field the commit left as it was", () => {
    const { api } = mount();
    act(() => api().commit({ partySize: "2" }));
    expect(api().marks.count).toBe(0);
  });

  it("does not mark a field the commit left empty, such as a table no longer offered", () => {
    const { api } = mount();
    act(() => api().commit({ partySize: "8" }, { tableId: "" }));
    expect(api().marks.filledFields).toEqual(["partySize"]);
    expect(api().marks.count).toBe(1);
  });

  it("unmarks a field typed over by hand and leaves the others marked", () => {
    const { api } = mount();
    act(() => api().commit({ partySize: "6", startTime: "19:00" }));
    act(() => api().edit("startTime", "20:00"));
    expect(api().marks.filledFields).toEqual(["partySize"]);
    // Typing the chat's value back in does not bring the mark back.
    act(() => api().edit("startTime", "19:00"));
    expect(api().marks.isFilled("startTime")).toBe(false);
  });

  it("keeps marks with no timer", () => {
    vi.useFakeTimers();
    const { api } = mount();
    act(() => api().commit({ partySize: "6" }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(api().marks.isFilled("partySize")).toBe(true);
  });

  it("clears every mark when the draft returns to its original values", () => {
    const { api } = mount();
    act(() => api().commit({ partySize: "6", startTime: "19:00" }));
    act(() => api().reset());
    expect(api().marks.count).toBe(0);
  });

  it("keeps the marks of an earlier commit when a later one lands", () => {
    const { api } = mount();
    act(() => api().commit({ partySize: "6" }));
    act(() => api().commit({ guestName: "Garcia" }));
    expect(api().marks.filledFields).toEqual(["partySize", "guestName"]);
  });
});

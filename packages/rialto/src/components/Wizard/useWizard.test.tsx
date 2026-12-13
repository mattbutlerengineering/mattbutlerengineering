import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWizard } from "./useWizard";
import type { WizardStep } from "./wizard-logic";

const Noop = () => null;
const required =
  (field: string) =>
  (v: Record<string, unknown>): Record<string, string> =>
    v[field] ? {} : { [field]: "Required" };

const steps: WizardStep[] = [
  {
    id: "party",
    title: "Party",
    fields: ["partySize"],
    component: Noop,
    validate: required("partySize"),
  },
  {
    id: "room",
    title: "Room",
    fields: ["room"],
    component: Noop,
    when: (v) => Number(v.partySize) >= 8,
  },
  {
    id: "contact",
    title: "Contact",
    fields: ["email"],
    component: Noop,
    validate: required("email"),
  },
];

function setup(extra: Partial<Parameters<typeof useWizard>[0]> = {}) {
  const onSubmit = vi.fn();
  const hook = renderHook(() => useWizard({ steps, onSubmit, ...extra }));
  return { onSubmit, ...hook };
}

describe("useWizard", () => {
  it("starts on the first step with the live list", () => {
    const { result } = setup();
    expect(result.current.step.id).toBe("party");
    expect(result.current.steps.map((s) => s.id)).toEqual(["party", "contact"]);
    expect(result.current.isFirst).toBe(true);
  });

  it("adds a conditional step when an earlier answer calls for it", () => {
    const { result } = setup();
    act(() => result.current.setValue("partySize", 10));
    expect(result.current.steps.map((s) => s.id)).toEqual(["party", "room", "contact"]);
    act(() => void result.current.next());
    expect(result.current.step.id).toBe("room");
  });

  it("blocks next until the step validates, then clears the error on edit", () => {
    const { result } = setup();
    act(() => void result.current.next());
    expect(result.current.step.id).toBe("party");
    expect(result.current.errors).toEqual({ partySize: "Required" });
    act(() => result.current.setValue("partySize", 2));
    expect(result.current.errors).toEqual({});
    act(() => void result.current.next());
    expect(result.current.step.id).toBe("contact");
  });

  it("prunes stale values and skips the hidden step when going back and changing an answer", () => {
    const { result } = setup();
    act(() => result.current.setValue("partySize", 10));
    act(() => void result.current.next());
    act(() => result.current.setValue("room", "private"));
    act(() => void result.current.next());
    expect(result.current.step.id).toBe("contact");
    act(() => result.current.back());
    expect(result.current.step.id).toBe("room");
    act(() => result.current.back());
    act(() => result.current.setValue("partySize", 2));
    expect(result.current.values).toEqual({ partySize: 2 });
    act(() => void result.current.next());
    expect(result.current.step.id).toBe("contact");
    act(() => result.current.back());
    expect(result.current.step.id).toBe("party");
  });

  it("does not allow jumping past a step that no longer validates", () => {
    const { result } = setup();
    expect(result.current.canGoTo(1)).toBe(false);
    act(() => result.current.setValue("partySize", 2));
    expect(result.current.canGoTo(1)).toBe(true);
    act(() => result.current.goTo(1));
    expect(result.current.step.id).toBe("contact");
  });

  it("submits only reachable values", async () => {
    const { result, onSubmit } = setup({
      initialValues: { partySize: 10, room: "private", email: "a@b.co", extra: "kept" },
    });
    act(() => result.current.setValue("partySize", 2));
    act(() => void result.current.next());
    await act(async () => {
      await result.current.next();
    });
    expect(onSubmit).toHaveBeenCalledWith({ partySize: 2, email: "a@b.co", extra: "kept" });
  });

  it("moves to the first failing step on submit", async () => {
    const { result, onSubmit } = setup({ initialValues: { partySize: 2 } });
    act(() => result.current.goTo(1));
    await act(async () => {
      await result.current.next();
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(result.current.errors).toEqual({ email: "Required" });
  });

  it("flags a rejected submit", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("nope"));
    const { result } = renderHook(() =>
      useWizard({ steps, onSubmit, initialValues: { partySize: 2, email: "a" } })
    );
    act(() => result.current.goTo(1));
    await act(async () => {
      await result.current.next();
    });
    expect(result.current.submitFailed).toBe(true);
    expect(result.current.submitting).toBe(false);
  });

  it("persists and restores answers and the current step", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    const first = setup({ persistKey: "t", storage });
    act(() => first.result.current.setValue("partySize", 2));
    act(() => void first.result.current.next());
    first.unmount();
    const second = setup({ persistKey: "t", storage });
    expect(second.result.current.values).toEqual({ partySize: 2 });
    expect(second.result.current.step.id).toBe("contact");
  });

  it("ignores corrupt persisted state", () => {
    const storage = { getItem: () => "{not json", setItem: () => {}, removeItem: () => {} };
    const { result } = setup({ persistKey: "t", storage });
    expect(result.current.step.id).toBe("party");
  });

  it("moves to the nearest remaining step when the current one becomes hidden", () => {
    const hiding: WizardStep[] = [
      { id: "party", title: "Party", fields: ["partySize"], component: Noop },
      {
        id: "room",
        title: "Room",
        fields: ["room"],
        component: Noop,
        when: (v) => v.hideRoom !== true,
      },
      { id: "contact", title: "Contact", fields: ["email"], component: Noop },
    ];
    const { result } = renderHook(() => useWizard({ steps: hiding, onSubmit: vi.fn() }));
    act(() => void result.current.next());
    expect(result.current.step.id).toBe("room");
    act(() => result.current.setValue("hideRoom", true));
    expect(result.current.step.id).toBe("contact");
    act(() => result.current.back());
    expect(result.current.step.id).toBe("party");
  });

  it("does not report a successful submit as failed when clearing storage throws", async () => {
    const storage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {
        throw new Error("denied");
      },
    };
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useWizard({
        steps,
        onSubmit,
        persistKey: "t",
        storage,
        initialValues: { partySize: 2, email: "a" },
      })
    );
    act(() => result.current.goTo(1));
    await act(async () => {
      await result.current.next();
    });
    expect(onSubmit).toHaveBeenCalled();
    expect(result.current.submitFailed).toBe(false);
  });
});

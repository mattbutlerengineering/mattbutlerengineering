import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useUnsavedChanges } from "./useUnsavedChanges.js";

const setup = (values: unknown, form?: unknown) =>
  renderHook(({ v, f }) => useUnsavedChanges(v, f), { initialProps: { v: values, f: form } });

it("is clean until a value differs from the one it opened with", () => {
  const { result, rerender } = setup({ name: "Ana", tags: ["vip"] });
  expect(result.current).toBe(false);
  rerender({ v: { name: "Ana", tags: ["vip", "regular"] }, f: undefined });
  expect(result.current).toBe(true);
  rerender({ v: { name: "Ana", tags: ["vip"] }, f: undefined });
  expect(result.current).toBe(false);
});

it("does not count a field that only went from unset to empty", () => {
  const { result, rerender } = setup({ name: undefined, note: null });
  rerender({ v: { name: "", note: "" } as never, f: undefined });
  expect(result.current).toBe(false);
});

it("starts over when another form opens", () => {
  const { result, rerender } = setup(null, false);
  rerender({ v: { name: "Lunch" } as never, f: true });
  expect(result.current).toBe(false);
  rerender({ v: { name: "Lunch hours" } as never, f: true });
  expect(result.current).toBe(true);
  rerender({ v: null as never, f: false });
  expect(result.current).toBe(false);
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { anySignal } from "./any-signal.js";

// Chrome before 116 has no AbortSignal.any.
describe("anySignal without AbortSignal.any", () => {
  const native = AbortSignal.any;
  beforeEach(() => {
    Reflect.set(AbortSignal, "any", undefined);
  });
  afterEach(() => {
    Reflect.set(AbortSignal, "any", native);
  });

  it.each([0, 1])("aborts with the reason of source %i", (index) => {
    const sources = [new AbortController(), new AbortController()];
    const signal = anySignal(sources.map((source) => source.signal));
    expect(signal.aborted).toBe(false);

    sources[index]!.abort("stop");

    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe("stop");
  });

  it("is already aborted when a source is", () => {
    const signal = anySignal([new AbortController().signal, AbortSignal.abort("gone")]);
    expect(signal.reason).toBe("gone");
  });
});

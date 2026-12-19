import { describe, expect, it, vi } from "vitest";
import type { Locator } from "@playwright/test";
import { toolbarProblems } from "./toolbar-checks.js";

const fakeInput = (result: string[] = []) => {
  const evaluate = vi.fn(async () => result);
  return { input: { evaluate } as unknown as Locator, evaluate };
};

describe("toolbarProblems", () => {
  it("reads the page once per width on a route with a header row", async () => {
    const { input, evaluate } = fakeInput();
    await toolbarProblems(input, "guests");
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it("reads the page once per width on a route without one", async () => {
    const { input, evaluate } = fakeInput();
    await toolbarProblems(input, "admin");
    expect(evaluate).toHaveBeenCalledTimes(1);
  });
});

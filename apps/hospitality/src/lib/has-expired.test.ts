import { expect, it } from "vitest";
import { hasExpired } from "./has-expired.js";

it("compares the expiry with now", () => {
  expect(hasExpired(new Date(Date.now() - 1000).toISOString())).toBe(true);
  expect(hasExpired(new Date(Date.now() + 60_000).toISOString())).toBe(false);
});

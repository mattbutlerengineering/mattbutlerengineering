import { describe, expect, it } from "vitest";
import { CREDENTIAL_KEYS } from "./redact.js";

const REQUIRED_CREDENTIAL_KEYS = [
  "authorization",
  "cookie",
  "set-cookie",
  "cookies",
  "proxy-authorization",
] as const;

describe("credential key set", () => {
  it.each(REQUIRED_CREDENTIAL_KEYS)("still contains %s", (key) => {
    expect(CREDENTIAL_KEYS.has(key)).toBe(true);
  });
});

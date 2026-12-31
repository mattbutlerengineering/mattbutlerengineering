import { afterEach, describe, expect, it, vi } from "vitest";

import { langfuseBaseUrl } from "./langfuse-base-url.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("langfuseBaseUrl", () => {
  it.each([
    ["the EU cloud when unset", undefined, "https://cloud.langfuse.com"],
    ["the EU cloud when empty", "", "https://cloud.langfuse.com"],
    ["the configured host", "https://us.cloud.langfuse.com", "https://us.cloud.langfuse.com"],
    ["no trailing slash", "https://us.cloud.langfuse.com/", "https://us.cloud.langfuse.com"],
  ])("returns %s", (_label, configured, expected) => {
    vi.stubEnv("LANGFUSE_BASE_URL", configured);
    expect(langfuseBaseUrl()).toBe(expected);
  });
});

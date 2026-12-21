import { describe, it, expect } from "vitest";
import { GEN_PROVIDER_IDS, cacheTokens, genPricingFor, resolveGenProvider } from "./gen-config.js";

describe("gen-config", () => {
  describe("resolveGenProvider", () => {
    it("defaults to anthropic when unset or blank", () => {
      expect(resolveGenProvider(undefined)).toBe("anthropic");
      expect(resolveGenProvider("   ")).toBe("anthropic");
    });

    it("resolves every known provider id case-insensitively", () => {
      for (const id of GEN_PROVIDER_IDS) {
        expect(resolveGenProvider(` ${id.toUpperCase()} `)).toBe(id);
      }
    });

    it("throws on unknown providers", () => {
      expect(() => resolveGenProvider("unknown")).toThrow(/Unknown GEN_PROVIDER "unknown"/);
    });
  });

  describe("genPricingFor", () => {
    it("returns pricing rates for anthropic and google", () => {
      expect(genPricingFor("anthropic")).toEqual({
        input: 0.1,
        output: 0.5,
        cacheRead: 0.01,
        cacheWrite: 0.125,
      });
      expect(genPricingFor("google")).toEqual({
        input: 0.25,
        output: 1.5,
        cacheRead: 0.025,
        cacheWrite: 0,
      });
    });
  });

  describe("cacheTokens", () => {
    it("prefers ai@7 usage.inputTokenDetails over provider metadata", () => {
      expect(
        cacheTokens(
          { inputTokenDetails: { cacheReadTokens: 120, cacheWriteTokens: 45 } },
          { anthropic: { usage: { cache_read_input_tokens: 999 } } }
        )
      ).toEqual({ read: 120, write: 45 });
    });

    it("falls back to raw anthropic usage snake_case counters", () => {
      expect(
        cacheTokens(
          {},
          {
            anthropic: {
              usage: { cache_read_input_tokens: 300, cache_creation_input_tokens: 50 },
            },
          }
        )
      ).toEqual({ read: 300, write: 50 });
    });

    it("falls back to legacy top-level anthropic fields and zeroes when absent", () => {
      expect(
        cacheTokens({}, { anthropic: { cacheReadInputTokens: 70, cacheCreationInputTokens: 10 } })
      ).toEqual({ read: 70, write: 10 });
      expect(cacheTokens({}, undefined)).toEqual({ read: 0, write: 0 });
    });
  });
});

import { describe, it, expect, vi } from "vitest";
import { getUnsubscribeTokenConfig } from "./unsubscribe-token.js";

describe("getUnsubscribeTokenConfig", () => {
  describe("in production (NODE_ENV=production)", () => {
    it("throws when UNSUBSCRIBE_TOKEN_SECRET is absent", () => {
      expect(() => getUnsubscribeTokenConfig({ nodeEnv: "production", secret: undefined })).toThrow(
        /UNSUBSCRIBE_TOKEN_SECRET/
      );
    });

    it("throws when UNSUBSCRIBE_TOKEN_SECRET is empty string", () => {
      expect(() => getUnsubscribeTokenConfig({ nodeEnv: "production", secret: "" })).toThrow(
        /UNSUBSCRIBE_TOKEN_SECRET/
      );
    });

    it("returns the secret when present", () => {
      const config = getUnsubscribeTokenConfig({
        nodeEnv: "production",
        secret: "a-real-prod-secret",
      });
      expect(config.secret).toBe("a-real-prod-secret");
    });
  });

  describe("in non-production (NODE_ENV=development)", () => {
    it("allows absent secret with a warning (does not throw)", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const config = getUnsubscribeTokenConfig({ nodeEnv: "development", secret: undefined });
      expect(config.secret).toBe("");
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/UNSUBSCRIBE_TOKEN_SECRET/));
      warn.mockRestore();
    });

    it("allows empty secret with a warning (does not throw)", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const config = getUnsubscribeTokenConfig({ nodeEnv: "development", secret: "" });
      expect(config.secret).toBe("");
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/UNSUBSCRIBE_TOKEN_SECRET/));
      warn.mockRestore();
    });

    it("returns the provided secret when set", () => {
      const config = getUnsubscribeTokenConfig({ nodeEnv: "development", secret: "dev-secret" });
      expect(config.secret).toBe("dev-secret");
    });
  });

  describe("in test environment (NODE_ENV=test)", () => {
    it("allows absent secret without throwing", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const config = getUnsubscribeTokenConfig({ nodeEnv: "test", secret: undefined });
      expect(config.secret).toBe("");
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/UNSUBSCRIBE_TOKEN_SECRET/));
      warn.mockRestore();
    });
  });
});

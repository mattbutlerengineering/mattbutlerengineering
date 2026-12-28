import { describe, it, expect } from "vitest";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import usersConfig from "../../stryker.config.mjs";

describe("stryker.config.mjs (#14617)", () => {
  it("runs vitest from a Stryker-only config that leaves out the seed subprocess test", async () => {
    expect(usersConfig.vitest.configFile).toBe("services/users/vitest.stryker.config.ts");
    // @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
    const { default: narrowed } = await import("../../services/users/vitest.stryker.config.ts");
    // seed-client.test.ts spawns `node --import tsx`, which cannot resolve tsx
    // inside Stryker's sandbox, so the dry run failed and no report was written.
    expect(narrowed.test?.exclude).toContain("src/seed-client.test.ts");
    expect(narrowed.test?.include).toEqual(["src/**/*.test.ts"]);
  });
});

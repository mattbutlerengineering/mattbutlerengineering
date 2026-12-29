import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("git in the scripts suite", () => {
  it("never starts background maintenance, whose lock file can vanish while a fixture is copied", () => {
    const value = execFileSync(
      "git",
      ["config", "--get", "--default", "unset", "maintenance.auto"],
      {
        encoding: "utf8",
      }
    );

    expect(value.trim()).toBe("false");
  });
});

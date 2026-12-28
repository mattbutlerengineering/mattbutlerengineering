import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sameEmail } from "./email-match.js";

describe("sameEmail (#14472)", () => {
  it("ignores letter case and leaves an ordinary address as it is", () => {
    expect(sameEmail("Ana.Ruiz+tag@example.com")).toEqual({
      equals: "Ana.Ruiz+tag@example.com",
      mode: "insensitive",
    });
  });

  it("escapes what SQL would read as a wildcard", () => {
    expect(sameEmail("a_b%c\\d@example.com").equals).toBe("a\\_b\\%c\\\\d@example.com");
  });
});

describe("case-insensitive equality", () => {
  const SRC = join(import.meta.dirname, "..");

  it("only goes through sameEmail", () => {
    const raw = /equals\b[^{}]*?mode:\s*["']insensitive["']/;
    const offenders = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
      (file) =>
        file.endsWith(".ts") &&
        !file.endsWith(".test.ts") &&
        !file.startsWith("generated") &&
        file !== "services/email-match.ts" &&
        raw.test(readFileSync(join(SRC, file), "utf8"))
    );
    expect(offenders).toEqual([]);
  });
});

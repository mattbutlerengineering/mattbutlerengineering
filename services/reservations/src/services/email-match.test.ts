import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { sameEmail } from "./email-match.js";

const SRC = join(import.meta.dirname, "..");

function sourceFiles(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.startsWith("generated")
  );
}

describe("sameEmail", () => {
  it("matches without regard to case", () => {
    expect(sameEmail("Jane@Example.com")).toEqual({
      equals: "Jane@Example.com",
      mode: "insensitive",
    });
  });

  it("escapes the characters ILIKE reads as wildcards or escapes", () => {
    expect(sameEmail("a_b%c\\d@example.com").equals).toBe("a\\_b\\%c\\\\d@example.com");
  });
});

describe("case-insensitive equality", () => {
  // Prisma runs `equals` + `mode: "insensitive"` as an unescaped ILIKE, so a
  // raw value there is a pattern: `_` matches any character.
  it("only goes through sameEmail", () => {
    const raw = /equals\b[^{}]*?mode:\s*["']insensitive["']/;
    const offenders = sourceFiles().filter(
      (file) =>
        file !== "services/email-match.ts" && raw.test(readFileSync(join(SRC, file), "utf8"))
    );
    expect(offenders).toEqual([]);
  });
});

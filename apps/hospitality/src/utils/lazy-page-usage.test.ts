import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "..");

describe("lazy named exports", () => {
  // A bare `lazy(() => import(x).then((m) => ({ default: m.X })))` throws while
  // a stale-chunk reload is in flight, because the import resolves `undefined`.
  it("all go through lazyPage", () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) => /default:\s*\w+\.\w+/.test(readFileSync(join(SRC, file), "utf8")))
      .filter((file) => file !== "utils/lazy-page.ts");

    expect(offenders).toEqual([]);
  });
});

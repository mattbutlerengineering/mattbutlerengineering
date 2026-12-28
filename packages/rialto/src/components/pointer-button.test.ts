import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const ROOT = dirname(fileURLToPath(import.meta.url));

/** `pointerdown` fires for every button, so each handler has to say which one it wants (#14557). */
describe("onPointerDown handlers", () => {
  it("read the pointer button", () => {
    const unchecked = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx") && !/\.(test|stories)\.tsx$/.test(file))
      .filter((file) => {
        const source = readFileSync(join(ROOT, file), "utf8");
        return source.includes("onPointerDown={") && !/\.button\b/.test(source);
      });

    expect(unchecked).toEqual([]);
  });
});

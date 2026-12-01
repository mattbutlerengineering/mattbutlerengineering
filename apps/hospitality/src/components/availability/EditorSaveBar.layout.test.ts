import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// CSS modules are not applied in jsdom, so the layout is pinned on the source rule.
const CSS = readFileSync(
  resolve(process.cwd(), "src/components/availability/EditorSaveBar.module.css"),
  "utf-8"
);

describe("EditorSaveBar actions on a phone", () => {
  it("keeps Discard and Save at the end edge, as on wider screens", () => {
    const phone = CSS.slice(CSS.indexOf("@media (max-width: 640px)"));
    const actions = phone.match(/\.actions\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(actions).not.toMatch(/justify-content:\s*flex-start/);
    expect(actions).not.toMatch(/margin-inline-start:\s*0/);
  });
});

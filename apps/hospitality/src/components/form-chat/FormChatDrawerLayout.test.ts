import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const here = import.meta.dirname;
const css = readFileSync(join(here, "FormChatDrawerLayout.module.css"), "utf8");
const drawerSource = readFileSync(
  join(here, "../../../../../packages/rialto/src/components/Drawer/Drawer.tsx"),
  "utf8"
);

describe("form chat drawer layout", () => {
  it("is two columns with the chat at 22rem, collapsing to one on a phone", () => {
    expect(/\.twoColumn \{[^}]*\}/.exec(css)?.[0]).toContain(
      "grid-template-columns: minmax(0, 22rem) minmax(0, 1fr);"
    );
    expect(css).toMatch(
      /@media \(max-width: 767px\) \{\s*\.twoColumn \{[^}]*grid-template-columns: minmax\(0, 1fr\)/
    );
  });

  it("widens the open wide drawer by the attribute rialto's Drawer really renders", () => {
    expect(drawerSource).toContain("data-rialto-drawer={`${side}-${size}`}");
    expect(css).toContain(
      ':global([data-rialto-drawer="right-wide"][role="dialog"]):has(.twoColumn)'
    );
  });

  it("uses tokens for spacing and no hard-coded colour", () => {
    expect(css).toContain("var(--rialto-space-lg)");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

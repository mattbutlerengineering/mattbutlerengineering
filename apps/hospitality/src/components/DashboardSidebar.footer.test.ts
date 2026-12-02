import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

// jsdom computes no layout, so pin the footer's alignment contract in the CSS source (#10879).
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? "";
}

describe("sidebar footer controls", () => {
  const sidebar = read("./DashboardSidebar.module.css");
  const picker = read("./LocalePicker/LocalePicker.module.css");

  it("start-aligns every footer button instead of centring its label", () => {
    const footerButtons = rule(sidebar, ".footer > button");
    expect(footerButtons).toMatch(/justify-content:\s*flex-start/);
    expect(footerButtons).toMatch(/width:\s*100%/);
  });

  it("does not restyle descendant buttons such as the feedback dialog actions", () => {
    expect(rule(sidebar, ".footer button")).toBe("");
  });

  it("start-aligns the sidebar language trigger without touching Retry or compact", () => {
    const trigger = rule(picker, '.root[data-variant="sidebar"] button.trigger');
    expect(trigger).toMatch(/justify-content:\s*flex-start/);
    expect(trigger).toMatch(/width:\s*100%/);
  });

  it("spaces the globe from the endonym on the span Button wraps its children in", () => {
    const trigger = rule(picker, "button.trigger > span");
    expect(trigger).toMatch(/gap:\s*var\(--rialto-space-sm\)/);
  });
});

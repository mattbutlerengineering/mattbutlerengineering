import { describe, it, expect } from "vitest";
import {
  findUndocumentedPackages,
  findUndocumentedApps,
  readAppsBullet,
} from "../check-agents-reference-package-list.mjs";

/**
 * `packages/hospitality-sidenav` and `packages/site-nav` were added without
 * a mention in docs/agents-reference.md's "Packages" bullet, which (unlike
 * root CLAUDE.md) has no generic packages/* catch-all — the drift this
 * check catches.
 */
describe("findUndocumentedPackages", () => {
  const packagesBullet = "- `packages/` — Shared libraries: `agent-core`, `types`.";

  it("flags a package dir the bullet doesn't name", () => {
    const findings = findUndocumentedPackages({
      packageDirs: ["agent-core", "site-nav"],
      packagesBullet,
    });
    expect(findings).toEqual(["site-nav"]);
  });

  it("does not flag a package dir the bullet already names", () => {
    const findings = findUndocumentedPackages({
      packageDirs: ["agent-core", "types"],
      packagesBullet,
    });
    expect(findings).toEqual([]);
  });

  it("does not partial-match one package name against another", () => {
    const findings = findUndocumentedPackages({
      packageDirs: ["agent-core-extra"],
      packagesBullet,
    });
    expect(findings).toEqual(["agent-core-extra"]);
  });
});

describe("findUndocumentedApps", () => {
  const appsBullet =
    "- `apps/` — Frontend React (Vite) applications: `marketing` (/), `hospitality` (/hospitality).";

  it("flags an app dir the bullet doesn't name", () => {
    const findings = findUndocumentedApps({
      appDirs: ["hospitality", "shell"],
      appsBullet,
    });
    expect(findings).toEqual(["shell"]);
  });

  it("does not flag an app dir the bullet already names", () => {
    const findings = findUndocumentedApps({
      appDirs: ["marketing", "hospitality"],
      appsBullet,
    });
    expect(findings).toEqual([]);
  });

  it("does not partial-match one app name against another", () => {
    const findings = findUndocumentedApps({
      appDirs: ["shell-extra"],
      appsBullet: "- `apps/` — `shell` (conformance E2E harness).",
    });
    expect(findings).toEqual(["shell-extra"]);
  });
});

describe("readAppsBullet", () => {
  it("extracts the apps bullet under Project Structure", () => {
    const content = [
      "# AGENTS.md",
      "",
      "## Project Identity",
      "- `apps/` — should be ignored",
      "",
      "## Project Structure",
      "",
      "- `apps/` — Frontend React (Vite) applications: `marketing` (/).",
      "- `services/` — Backend APIs.",
      "",
      "## Other Section",
      "- `apps/` — should also be ignored",
    ].join("\n");

    expect(readAppsBullet(content)).toBe(
      "- `apps/` — Frontend React (Vite) applications: `marketing` (/)."
    );
  });

  it("returns empty string when Project Structure heading is missing", () => {
    expect(readAppsBullet("# AGENTS.md\n\n- `apps/` — `marketing` (/).\n")).toBe("");
  });

  it("returns empty string when the apps bullet is missing from Project Structure", () => {
    const content = [
      "## Project Structure",
      "",
      "- `services/` — Backend APIs.",
      "",
      "## Other Section",
      "- `apps/` — `marketing` (/).",
    ].join("\n");

    expect(readAppsBullet(content)).toBe("");
  });
});

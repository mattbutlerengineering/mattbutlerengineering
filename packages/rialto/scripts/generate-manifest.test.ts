// @vitest-environment node
/**
 * TDD: generate-manifest.ts must consume the canonical introspectComponents()
 * model from component-metadata.ts rather than duplicating TS-Compiler-API
 * parsing. Manifest output components must be byte-identical to what the old
 * generator produced.
 */
import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { introspectComponents, type ComponentMetadata } from "./component-metadata.js";
import { buildManifest } from "./generate-manifest.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RIALTO_ROOT = path.resolve(__dirname, "..");

describe("buildManifest", () => {
  // introspectComponents() runs a full TS Compiler API program+typecheck —
  // expensive enough that calling it fresh per-test (as this file used to,
  // 9 times) multiplies that cost by 9x and, under CI's real turbo-parallel
  // contention, pushed individual tests past vitest's 15s timeout
  // (nightly-compliance #4701/#4780/#4877/#4947/#4997/#5052). One parse
  // shared by all tests below, same pattern already used correctly in
  // all-artifacts.drift.test.ts.
  let components: ComponentMetadata[];

  beforeAll(() => {
    components = introspectComponents(RIALTO_ROOT);
  });

  it("accepts ComponentMetadata[] and returns a Manifest with matching component count", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(RIALTO_ROOT, "package.json"), "utf-8")) as {
      version: string;
    };

    const manifest = buildManifest(components, pkg.version, "2026-01-01T00:00:00.000Z");

    expect(manifest.version).toBe(pkg.version);
    expect(manifest.generatedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(manifest.components).toHaveLength(components.length);
  });

  it("omits characterLimits when empty (byte-identity rule)", () => {
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    // AccordionItem has no character limits — must not appear in output
    const accordionItem = manifest.components.find((c) => c.name === "AccordionItem");
    expect(accordionItem).toBeDefined();
    expect(Object.prototype.hasOwnProperty.call(accordionItem, "characterLimits")).toBe(false);
  });

  it("includes characterLimits when non-empty", () => {
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    const button = manifest.components.find((c) => c.name === "Button");
    expect(button?.characterLimits).toBeDefined();
    expect(button!.characterLimits!.length).toBeGreaterThan(0);
  });

  it("props contain only manifest fields (no resolvedType or declaredInRialto)", () => {
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    const button = manifest.components.find((c) => c.name === "Button");
    expect(button).toBeDefined();

    for (const prop of button!.props) {
      expect(Object.prototype.hasOwnProperty.call(prop, "resolvedType")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(prop, "declaredInRialto")).toBe(false);
    }
  });

  it("components are in byte-order (not localeCompare)", () => {
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    const names = manifest.components.map((c) => c.name);
    const sortedByByteOrder = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(names).toEqual(sortedByByteOrder);
  });

  it("manifest has no importPath per component (manifest-specific format)", () => {
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    for (const comp of manifest.components) {
      expect(Object.prototype.hasOwnProperty.call(comp, "importPath")).toBe(false);
    }
  });

  it("filters out HTML-inherited props, keeping only props declared in rialto source", () => {
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    // Chalkboard extends HTMLAttributes<HTMLElement>; the inherited HTML
    // attribute bleed-through (onClick, tabIndex, hidden, …) must be gone.
    const chalkboard = manifest.components.find((c) => c.name === "Chalkboard");
    expect(chalkboard).toBeDefined();
    const names = chalkboard!.props.map((p) => p.name);
    expect(names).not.toContain("onClick");
    expect(names).not.toContain("tabIndex");
    expect(names).not.toContain("hidden");
    // …but its own declared props survive.
    expect(names).toEqual(["title", "subtitle", "variant", "framed"]);
  });

  it("keeps legitimately declared aria-* props (IconButton aria-label)", () => {
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    const iconButton = manifest.components.find((c) => c.name === "IconButton");
    expect(iconButton).toBeDefined();
    expect(iconButton!.props.map((p) => p.name)).toContain("aria-label");
  });

  it("lists InputGroup wrapper props so the showcase Props table has rows", () => {
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    const inputGroup = manifest.components.find((c) => c.name === "InputGroup");
    expect(inputGroup).toBeDefined();
    expect(inputGroup!.props.map((p) => p.name)).toEqual(
      expect.arrayContaining(["className", "aria-label", "aria-labelledby"])
    );
    expect(inputGroup!.slots).toContain("children");
  });

  it("keeps props declared outside src/components (RialtoProvider vibe/vibeOverrides/theme/persistTheme/locale/messages)", () => {
    // Regression for #3375: RialtoProviderProps is declared in src/providers,
    // not src/components. When the declaredInRialto boundary was scoped to
    // src/components, these three genuine public props were misclassified as
    // HTMLAttributes bleed-through and dropped, leaving props: []. The boundary
    // is the whole src root, so provider-authored props must survive.
    const manifest = buildManifest(components, "0.0.0", "2026-01-01T00:00:00.000Z");

    const provider = manifest.components.find((c) => c.name === "RialtoProvider");
    expect(provider).toBeDefined();
    const names = provider!.props.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(["vibe", "vibeOverrides", "theme"]));
    // …and its RialtoProviderProps does not extend HTMLAttributes, so these
    // six are the ENTIRE projected API — no HTML bleed-through admitted.
    expect(names).toEqual(["vibe", "vibeOverrides", "theme", "persistTheme", "locale", "messages"]);
  });
});

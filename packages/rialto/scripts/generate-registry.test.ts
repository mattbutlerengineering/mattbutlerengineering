// @vitest-environment node
/**
 * TDD: generate-registry.ts must consume the canonical introspectComponents()
 * model from component-metadata.ts rather than duplicating TS-Compiler-API
 * parsing.  Registry output must remain byte-identical to the committed
 * registry.json.
 */
import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { introspectComponents, type ComponentMetadata } from "./component-metadata.js";
import { buildRegistry } from "./generate-registry.js";
import { parseKeyboardTags } from "./component-docs.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RIALTO_ROOT = path.resolve(__dirname, "..");

describe("buildRegistry", () => {
  // introspectComponents() runs a full TS Compiler API program+typecheck —
  // expensive enough that calling it fresh per-test (as this file used to)
  // multiplies that cost by 5x and, under CI's real turbo-parallel contention,
  // pushed individual tests past vitest's 15s timeout (nightly-compliance
  // #4701/#4780/#4877/#4947/#4997/#5052). One parse shared by all tests below,
  // same pattern already used correctly in all-artifacts.drift.test.ts.
  let components: ComponentMetadata[];

  beforeAll(() => {
    components = introspectComponents(RIALTO_ROOT);
  });

  it("accepts ComponentMetadata[] and returns a Registry with matching component count", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(RIALTO_ROOT, "package.json"), "utf-8")) as {
      version: string;
    };

    const registry = buildRegistry(components, pkg.version);

    expect(registry.version).toBe(pkg.version);
    expect(registry.components).toHaveLength(components.length);
  });

  it("maps importPath from ComponentMetadata", () => {
    const registry = buildRegistry(components, "0.0.0");

    for (const comp of registry.components) {
      expect(comp.importPath).toBe("@mattbutlerengineering/rialto");
    }
  });

  it("omits characterLimits when empty (byte-identity rule)", () => {
    const registry = buildRegistry(components, "0.0.0");

    // AccordionItem has no character limits — must not appear in output
    const accordionItem = registry.components.find((c) => c.name === "AccordionItem");
    expect(accordionItem).toBeDefined();
    expect(Object.prototype.hasOwnProperty.call(accordionItem, "characterLimits")).toBe(false);
  });

  it("props contain only registry fields (name, type, required; optional default, description)", () => {
    const registry = buildRegistry(components, "0.0.0");

    const button = registry.components.find((c) => c.name === "Button");
    expect(button).toBeDefined();

    for (const prop of button!.props) {
      // Required registry fields
      expect(typeof prop.name).toBe("string");
      expect(typeof prop.type).toBe("string");
      expect(typeof prop.required).toBe("boolean");
      // Must NOT include canonical-model-only fields
      expect(Object.prototype.hasOwnProperty.call(prop, "resolvedType")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(prop, "declaredInRialto")).toBe(false);
    }
  });

  it("produces JSON identical to committed registry.json", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(RIALTO_ROOT, "package.json"), "utf-8")) as {
      version: string;
    };

    const registry = buildRegistry(components, pkg.version);
    const serialized = JSON.stringify(registry, null, 2) + "\n";

    const committed = fs.readFileSync(path.join(RIALTO_ROOT, "registry.json"), "utf-8");
    expect(serialized).toBe(committed);
  });
});

describe("buildRegistry: defaults, allowed values and keyboard", () => {
  const FIXTURE_ROOT = path.join(__dirname, "fixtures/tagged-components");
  let registry: ReturnType<typeof buildRegistry>;

  beforeAll(() => {
    registry = buildRegistry(introspectComponents(FIXTURE_ROOT), "0.0.0");
  });

  const component = (name: string) => registry.components.find((c) => c.name === name)!;
  const prop = (name: string) => component("Panel").props.find((p) => p.name === name)!;

  it("emits the JSDoc @default tag and keeps it out of the description", () => {
    expect(prop("tone").default).toBe('"quiet"');
    expect(prop("tone").description).toBe("Visual tone.");
    expect(prop("title")).not.toHaveProperty("default");
  });

  it("falls back to the destructuring initializer; @default still wins", () => {
    const tag = (name: string) => component("Tag").props.find((p) => p.name === name)!;
    expect(tag("variant").default).toBe('"info"');
    expect(tag("size").default).toBe('"lg"');
    expect(tag("label")).not.toHaveProperty("default");
  });

  it("expands a type alias to its sorted literal values", () => {
    expect(prop("tone").values).toEqual(["loud", "quiet"]);
    expect(prop("level").values).toEqual([1, 2, 3]);
  });

  it("lists no values for booleans, strings or unions open to any number", () => {
    expect(prop("open")).not.toHaveProperty("values");
    expect(prop("title")).not.toHaveProperty("values");
    expect(prop("width")).not.toHaveProperty("values");
  });

  it("emits @keyboard bindings and the focus target from the props interface", () => {
    expect(component("Panel").keyboard).toEqual([
      { press: "Escape", action: "Closes the panel" },
      { press: "Tab / Shift+Tab", action: "Cycles focus inside the panel" },
    ]);
    expect(component("Panel").focus).toBe("Moves to the first control on open");
  });

  it("emits @invalid tags as invalidCombinations, omitted without them", () => {
    expect(component("Panel").invalidCombinations).toEqual([
      "`open={false}` with `level={3}`: nothing renders.",
    ]);
    expect(component("Rule")).not.toHaveProperty("invalidCombinations");
  });

  it("reads @keyboard from the component itself, and omits both fields without tags", () => {
    expect(component("Chip").keyboard).toEqual([{ press: "Enter", action: "Selects the chip" }]);
    expect(component("Chip")).not.toHaveProperty("focus");
    expect(component("Rule")).not.toHaveProperty("keyboard");
  });
});

describe("parseKeyboardTags", () => {
  it('fails on a tag with no "press - action" separator, naming the component', () => {
    expect(() => parseKeyboardTags("Broken", ["Escape closes"])).toThrow(/Broken.*Escape closes/);
  });
});

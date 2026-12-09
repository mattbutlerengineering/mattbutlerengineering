// @vitest-environment node
/**
 * Drift checks for the docs an agent reads before using Rialto: ai-usage.md,
 * the specs and the registry (docs/plans/2026-12-09-ai-ready-docs-plan.md).
 */
import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { introspectComponents, type ComponentMetadata } from "./component-metadata.js";

const RIALTO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMPONENTS_DIR = path.join(RIALTO_ROOT, "src/components");
const SPECS_DIR = path.join(RIALTO_ROOT, "specs");

/**
 * Directories with nothing to operate from the keyboard. Every other directory
 * must document its keys with `@keyboard`, so a new component has to pick.
 */
const NON_INTERACTIVE = new Set([
  "AppBar",
  "AspectRatio",
  "Avatar",
  "Badge",
  "BarChart",
  "Card",
  "Chalkboard",
  "Champagne",
  "Constellation",
  "Contour",
  "DataList",
  "DepartureBoard",
  "Divider",
  "DustMotes",
  "Ember",
  "Fireflies",
  "FlipDot",
  "FormField",
  "GuestCards",
  "Handshake",
  "Heading",
  "Kbd",
  "Letterboard",
  "Meter",
  "NeonSign",
  "PaperEnvelope",
  "PaperFold",
  "PaperLoader",
  "PaperReceipt",
  "PaperStamp",
  "PaperTear",
  "PaperTicket",
  "Progress",
  "ReservationList",
  "SilkFlow",
  "Skeleton",
  "SplitFlap",
  "SplitScreenExit",
  "Stack",
  "Stat",
  "StatusLED",
  "Steam",
  "StickerPeel",
  "Text",
  "Timeline",
  "VisuallyHidden",
  "WatchLoader",
]);

/** Interactive directories still without `@keyboard`. Only ever shrinks. */
const KEYBOARD_PENDING: string[] = [
  "Accordion",
  "Alert",
  "Autocomplete",
  "Banner",
  "Breadcrumb",
  "Button",
  "Calendar",
  "ChatPanel",
  "Checkbox",
  "Collapsible",
  "Combobox",
  "CommandPalette",
  "ConfirmDialog",
  "ContextMenu",
  "DataTable",
  "DatePicker",
  "DateRange",
  "DateRangePicker",
  "Dialog",
  "DisabledTooltip",
  "Drawer",
  "DropdownMenu",
  "EmptyState",
  "ErrorBoundary",
  "FeedbackDialog",
  "FileUpload",
  "Footer",
  "Form",
  "GlobalNav",
  "Hero",
  "HoverCard",
  "IconButton",
  "ImageUpload",
  "Input",
  "InputGroup",
  "Listbox",
  "MasterOverride",
  "Navbar",
  "NavigationMenu",
  "NumberInput",
  "PageHeader",
  "Pagination",
  "PinInput",
  "Popover",
  "ScrollArea",
  "SegmentedControl",
  "Select",
  "Sidebar",
  "Slider",
  "Steps",
  "Table",
  "Tabs",
  "Tag",
  "TagsInput",
  "TapeChart",
  "TextArea",
  "ThemeToggle",
  "TimePicker",
  "TimeSlots",
  "Toast",
  "Toggle",
  "Toolbar",
  "Tooltip",
  "Tree",
];

function read(file: string): string {
  return fs.readFileSync(path.join(RIALTO_ROOT, file), "utf-8");
}

/** `_ambient` and friends are shared internals, not components. */
const componentDirs = fs
  .readdirSync(COMPONENTS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
  .map((entry) => entry.name)
  .sort();

let components: ComponentMetadata[];

beforeAll(() => {
  components = introspectComponents(RIALTO_ROOT);
});

const inDirectory = (dir: string) => components.filter((c) => c.subpath === dir);

describe("ai-usage.md", () => {
  const doc = read("docs/ai-usage.md");

  /** The names in the second column of the "Finding Components" table. */
  const listed = doc
    .split("## Finding Components")[1]!
    .split("\n## ")[0]!
    .split("\n")
    .filter((line) => line.startsWith("| **"))
    .flatMap((line) => line.split("|")[2]!.split(","))
    .map((name) => name.trim());

  it("lists only components that are in the registry", () => {
    const names = new Set(components.map((c) => c.name));
    expect(listed.length).toBeGreaterThan(40);
    expect(listed.filter((name) => !names.has(name))).toEqual([]);
  });

  it("states the real number of component directories", () => {
    expect(doc).toContain(`Rialto has ${componentDirs.length} component directories`);
  });
});

describe("specs/*.spec.md", () => {
  const specs = fs.readdirSync(SPECS_DIR).filter((file) => file.endsWith(".spec.md"));

  /** `data-list.spec.md` describes `DataList`; `toast` the `Toast` directory. */
  function entryFor(spec: string): ComponentMetadata | undefined {
    const name = spec
      .replace(".spec.md", "")
      .split("-")
      .map((part) => part[0]!.toUpperCase() + part.slice(1))
      .join("");
    return components.find((c) => c.name === name) ?? inDirectory(name)[0];
  }

  /** First column of the Props table, up to any `###` item-shape table. */
  function documentedProps(spec: string): string[] {
    const section = read(`specs/${spec}`).split(/^## Props.*$/m)[1] ?? "";
    return [...section.split(/^##/m)[0]!.matchAll(/^\| `([\w-]+)`/gm)].map((m) => m[1]!);
  }

  it.each(specs)("%s matches a registry entry and its props", (spec) => {
    const entry = entryFor(spec);
    expect(entry, `${spec} has no registry entry`).toBeDefined();

    const documented = documentedProps(spec);
    const published = entry!.props.filter((p) => p.declaredInRialto).map((p) => p.name);
    // A table may also name slots and inherited HTML attributes such as `disabled`.
    const accepted = new Set([...entry!.props.map((p) => p.name), ...entry!.slots, "children"]);

    expect(
      published.filter((name) => !documented.includes(name)),
      "missing rows"
    ).toEqual([]);
    expect(
      documented.filter((name) => !accepted.has(name)),
      "unknown rows"
    ).toEqual([]);
  });
});

describe("component directories", () => {
  const hasKeyboard = (dir: string) => inDirectory(dir).some((c) => c.keyboard !== undefined);

  it("each have a registry entry with a description", () => {
    expect(componentDirs.filter((dir) => !inDirectory(dir).some((c) => c.description))).toEqual([]);
  });

  it("document their keys when interactive", () => {
    const undocumented = componentDirs.filter(
      (dir) => !NON_INTERACTIVE.has(dir) && !hasKeyboard(dir)
    );
    expect(undocumented).toEqual(KEYBOARD_PENDING);
  });

  it("are not listed as non-interactive once removed or tagged", () => {
    const stale = [...NON_INTERACTIVE].filter(
      (dir) => !componentDirs.includes(dir) || hasKeyboard(dir)
    );
    expect(stale).toEqual([]);
  });
});

describe("coverage ratchet", () => {
  const baseline = JSON.parse(read("scripts/ai-docs-baseline.json")) as {
    componentsWithKeyboard: number;
    propsWithDescription: number;
  };

  it("never loses a component with documented keys", () => {
    const count = components.filter((c) => c.keyboard !== undefined).length;
    expect(count).toBeGreaterThanOrEqual(baseline.componentsWithKeyboard);
  });

  it("never loses a prop description", () => {
    const count = components
      .flatMap((c) => c.props)
      .filter((p) => p.declaredInRialto && p.description !== undefined).length;
    expect(count).toBeGreaterThanOrEqual(baseline.propsWithDescription);
  });
});

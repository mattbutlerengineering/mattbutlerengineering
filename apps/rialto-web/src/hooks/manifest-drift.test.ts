/**
 * Drift guard: verifies that the forms, feedback, navigation, layout, overlays,
 * and data category components documented in the showcase have corresponding entries
 * in the compiled rialto manifest.
 *
 * When a component is added to a category but the manifest is not
 * regenerated, this test fails — preventing silent documentation drift.
 */
import { describe, it, expect } from "vitest";
import manifest from "@mattbutlerengineering/rialto/manifest";

/**
 * The component names documented in the forms showcase category.
 * Update this list only when adding or removing a forms page.
 */
const FORMS_COMPONENTS = [
  "Button",
  "Input",
  "TextArea",
  "NumberInput",
  "Checkbox",
  "RadioGroup",
  "Toggle",
  "Slider",
  "Select",
  "PinInput",
  "TagsInput",
  "SegmentedControl",
  "Autocomplete",
  "InputGroup",
  "Calendar",
  "DatePicker",
] as const;

/**
 * The component names documented in the feedback showcase category.
 * Update this list only when adding or removing a feedback page.
 */
const FEEDBACK_COMPONENTS = [
  "Alert",
  "Banner",
  "EmptyState",
  "Progress",
  "Spinner",
  "Skeleton",
  "SkeletonGroup",
] as const;

describe("manifest drift guard — forms category", () => {
  const manifestNames = new Set(manifest.components.map((c) => c.name));

  it.each(FORMS_COMPONENTS)("manifest contains props for forms component: %s", (componentName) => {
    expect(
      manifestNames.has(componentName),
      `Component "${componentName}" is documented in the forms showcase but missing from the rialto manifest. ` +
        `Run "pnpm build --filter @mattbutlerengineering/rialto" to regenerate the manifest.`
    ).toBe(true);
  });
});

describe("manifest drift guard — feedback category", () => {
  const manifestNames = new Set(manifest.components.map((c) => c.name));

  it.each(FEEDBACK_COMPONENTS)(
    "manifest contains props for feedback component: %s",
    (componentName) => {
      expect(
        manifestNames.has(componentName),
        `Component "${componentName}" is documented in the feedback showcase but missing from the rialto manifest. ` +
          `Run "pnpm build --filter @mattbutlerengineering/rialto" to regenerate the manifest.`
      ).toBe(true);
    }
  );
});

/**
 * The component names documented in the navigation showcase category.
 * Includes sub-types (NavItem) rendered alongside their parent component.
 * Update this list only when adding or removing a navigation page.
 */
const NAVIGATION_COMPONENTS = [
  "Breadcrumb",
  "Navbar",
  "NavigationMenu",
  "NavItem",
  "Pagination",
  "Sidebar",
  "Steps",
  "Tabs",
] as const;

/**
 * The component names documented in the layout showcase category.
 * Includes sub-types (AccordionItem) rendered alongside their parent component.
 * Update this list only when adding or removing a layout page.
 */
const LAYOUT_COMPONENTS = [
  "Accordion",
  "AccordionItem",
  "AspectRatio",
  "Collapsible",
  "Divider",
  "Footer",
  "Hero",
  "PageHeader",
  "ScrollArea",
  "SplitScreenExit",
  "Stack",
  "Text",
  "VisuallyHidden",
] as const;

/**
 * The component names documented in the overlays showcase category.
 * Includes sub-types (CommandItem) rendered alongside their parent component.
 * Note: DropdownMenu's "MenuItem Type" section has no manifest entry — that shape
 * is an internal union type, not a top-level component (documented exception).
 * Update this list only when adding or removing an overlays page.
 */
const OVERLAYS_COMPONENTS = [
  "CommandPalette",
  "CommandItem",
  "ConfirmDialog",
  "ContextMenu",
  "Dialog",
  "DisabledTooltip",
  "Drawer",
  "DropdownMenu",
  "HoverCard",
  "Popover",
  "Tooltip",
] as const;

describe("manifest drift guard — navigation category", () => {
  const manifestNames = new Set(manifest.components.map((c) => c.name));

  it.each(NAVIGATION_COMPONENTS)(
    "manifest contains props for navigation component: %s",
    (componentName) => {
      expect(
        manifestNames.has(componentName),
        `Component "${componentName}" is documented in the navigation showcase but missing from the rialto manifest. ` +
          `Run "pnpm build --filter @mattbutlerengineering/rialto" to regenerate the manifest.`
      ).toBe(true);
    }
  );
});

describe("manifest drift guard — layout category", () => {
  const manifestNames = new Set(manifest.components.map((c) => c.name));

  it.each(LAYOUT_COMPONENTS)(
    "manifest contains props for layout component: %s",
    (componentName) => {
      expect(
        manifestNames.has(componentName),
        `Component "${componentName}" is documented in the layout showcase but missing from the rialto manifest. ` +
          `Run "pnpm build --filter @mattbutlerengineering/rialto" to regenerate the manifest.`
      ).toBe(true);
    }
  );
});

describe("manifest drift guard — overlays category", () => {
  const manifestNames = new Set(manifest.components.map((c) => c.name));

  it.each(OVERLAYS_COMPONENTS)(
    "manifest contains props for overlays component: %s",
    (componentName) => {
      expect(
        manifestNames.has(componentName),
        `Component "${componentName}" is documented in the overlays showcase but missing from the rialto manifest. ` +
          `Run "pnpm build --filter @mattbutlerengineering/rialto" to regenerate the manifest.`
      ).toBe(true);
    }
  );
});

/**
 * The component names documented in the data showcase category that are migrated
 * to consume props from the manifest (via <PropsTable component="X" />).
 *
 * Deferred (not in this list):
 * - Toast: imperative API (toast() function call), not rendered as JSX with props;
 *   no manifest entry.
 * - TimelineEvent, TreeNode: internal type shapes, not top-level components.
 * - DropdownMenu's "MenuItem Type": internal union type, not a manifest component.
 *
 * Update this list only when adding or removing a data category page.
 */
const DATA_COMPONENTS = [
  "Avatar",
  "AvatarGroup",
  "Badge",
  "Card",
  "Chalkboard",
  "Letterboard",
  "ChalkboardItem",
  "ChalkboardSection",
  "DataList",
  "Kbd",
  "Meter",
  "Shortcut",
  "SilkFlow",
  "Contour",
  "Ember",
  "Champagne",
  "DustMotes",
  "Fireflies",
  "Steam",
  "Constellation",
  "SplitFlap",
  "Stat",
  "Table",
  "Tag",
  "AnimatedTag",
  "TapeChart",
  "Timeline",
  "Tree",
  "NeonSign",
] as const;

describe("manifest drift guard — InputGroup props", () => {
  it("lists InputGroup wrapper props so the showcase Props table has rows", () => {
    const entry = manifest.components.find((c) => c.name === "InputGroup");
    expect(entry, "InputGroup is missing from the rialto manifest.").toBeDefined();
    expect(
      entry!.props.map((p) => p.name),
      'InputGroup is in the manifest with no props, so its Props table renders "No data". ' +
        'Declare the wrapper props on InputGroupProps and run "pnpm build --filter @mattbutlerengineering/rialto".'
    ).toEqual(expect.arrayContaining(["className", "aria-label", "aria-labelledby"]));
  });
});

describe("manifest drift guard — documented data shapes", () => {
  it.each([
    ["AccordionItem", ["id", "title", "content", "disabled"]],
    ["CommandItem", ["id", "label", "group", "shortcut", "icon", "onSelect", "alwaysShow"]],
    ["NavItem", ["label", "href", "children"]],
  ] as const)("%s lists its fields in the compiled manifest", (name, fields) => {
    const entry = manifest.components.find((c) => c.name === name);
    expect(
      entry,
      `Shape "${name}" is documented in the showcase but missing from the rialto manifest.`
    ).toBeDefined();
    expect(
      entry!.props.map((p) => p.name),
      `Shape "${name}" is in the manifest with no fields, so its Type table renders "No data". ` +
        `Run "pnpm build --filter @mattbutlerengineering/rialto" after teaching introspectComponents() to read the shape's own interface.`
    ).toEqual([...fields]);
  });
});

describe("manifest drift guard — data category", () => {
  const manifestNames = new Set(manifest.components.map((c) => c.name));

  it.each(DATA_COMPONENTS)("manifest contains props for data component: %s", (componentName) => {
    expect(
      manifestNames.has(componentName),
      `Component "${componentName}" is documented in the data showcase but missing from the rialto manifest. ` +
        `Run "pnpm build --filter @mattbutlerengineering/rialto" to regenerate the manifest.`
    ).toBe(true);
  });
});

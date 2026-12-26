import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { catalog } from "@mbe/rialto-catalog/catalog";
import { TEMPLATES } from "./TemplateGallery.js";

vi.mock("@mattbutlerengineering/rialto", () => ({ Badge: () => null, Shortcut: () => null }));

// The mechanical half of docs/template-coverage-audit.md. A prompt steers a
// model, so "reached" is a judgement, not a guarantee the model emits the
// component. What this file pins is that every judgement is written down next
// to the words it rests on: each claim names a template and a phrase that must
// still be in that template's prompt. Reword the prompt and the claim fails.
const AUDIT_DOC = join(__dirname, "../../docs/template-coverage-audit.md");

type Claim = readonly [templateId: string, phrase: string];

const REACHED: Readonly<Record<string, readonly Claim[]>> = {
  Accordion: [
    ["app-shell", "built from an Accordion"],
    ["compact-toolbar", "accordion panel"],
  ],
  Alert: [["notification-center", "alert messages"]],
  AppBar: [["app-shell", "an AppBar"]],
  AspectRatio: [["blog-layout", "featured image"]],
  Autocomplete: [["feature-flags-panel", "autocomplete search field"]],
  Avatar: [
    ["team-directory", "an avatar"],
    ["blog-layout", "author bio"],
  ],
  Badge: [
    ["analytics-dashboard", "Badges showing"],
    ["capacity-monitor", "a badge"],
  ],
  Banner: [["notification-center", "announcement banner"]],
  BarChart: [["analytics-dashboard", "a BarChart"]],
  Breadcrumb: [["docs-wiki-page", "breadcrumb trail"]],
  Button: [
    ["secure-verification", "resend code Button"],
    ["delete-confirmation-flow", "delete Button"],
    ["modal-form-dialog", "Add Guest button"],
  ],
  Card: [
    ["analytics-dashboard", "KPI cards"],
    ["kanban-board", "task cards"],
    ["restaurant-reservations-board", "a Card listing"],
  ],
  Checkbox: [
    ["delete-confirmation-flow", "acknowledgment Checkbox"],
    ["survey-form", "checkboxes for"],
  ],
  Collapsible: [["timeline", "expandable details"]],
  Combobox: [["compact-toolbar", "combobox field"]],
  CommandPalette: [["command-search-palette", "Command palette"]],
  ConfirmDialog: [
    ["settings-modal-flow", "confirmation Dialog"],
    ["delete-confirmation-flow", "confirmation Dialog"],
  ],
  ContextMenu: [["floor-plan-browser", "right-click menu"]],
  DataList: [
    ["record-detail-panel", "a DataList of label-and-value pairs"],
    ["sales-dashboard", "a DataList of stages"],
    ["integration-handshake", "per-station result DataList"],
  ],
  DataTable: [
    ["analytics-dashboard", "recent activity DataTable"],
    ["data-table", "Sortable, filterable data table"],
  ],
  DepartureBoard: [["live-departures-board", "a DepartureBoard"]],
  DateRangePicker: [["covers-report", "DateRangePicker"]],
  Dialog: [["modal-form-dialog", "opens a Dialog"]],
  DisabledTooltip: [
    ["command-search-palette", "a tooltip on any unavailable command"],
    ["delete-confirmation-flow", "starts disabled with a Tooltip"],
  ],
  Drawer: [["settings-modal-flow", "slide-out Drawer"]],
  DropdownMenu: [["row-actions-menu", "opens a DropdownMenu"]],
  EmptyState: [["loading-empty-states", "a friendly EmptyState"]],
  FileUpload: [["guest-list-import", "drops in a CSV file"]],
  ErrorBoundary: [["loading-empty-states", "wrapped in an ErrorBoundary"]],
  Footer: [["docs-wiki-page", "site footer"]],
  GlobalNav: [["manager-back-office", "a GlobalNav above it"]],
  GuestCards: [["guest-list-import", "GuestCards previewing"]],
  Handshake: [["integration-handshake", "a Handshake instrument"]],
  Heading: [["help-center-page", "section headings"]],
  Hero: [
    ["landing-page", "with hero"],
    ["app-shell", "a hero section"],
  ],
  HoverCard: [["command-search-palette", "a hover card"]],
  IconButton: [["compact-toolbar", "icon buttons"]],
  ImageUpload: [["menu-item-editor", "a photo upload"]],
  Input: [
    ["appointment-scheduler", "an Input for"],
    ["settings-modal-flow", "Toggles and Inputs"],
  ],
  InputGroup: [["checkout-form", "shipping, payment"]],
  Kbd: [["keyboard-shortcuts", "physical keyboard key"]],
  Listbox: [["host-stand-sections", "Listbox"]],
  LoyaltyCard: [["regulars-club-card", "LoyaltyCard"]],
  Meter: [["capacity-monitor", "as meters"]],
  Navbar: [["app-shell", "a Navbar pinned to the bottom"]],
  NavigationMenu: [["app-shell", "NavigationMenu"]],
  NumberInput: [["inventory-editor", "stepper-based number inputs"]],
  PageHeader: [["docs-wiki-page", "a page header"]],
  Pagination: [["data-table", "pagination"]],
  PaymentCard: [["deposit-card-preview", "PaymentCard"]],
  PinInput: [["secure-verification", "6-digit PinInput"]],
  Popover: [["appointment-scheduler", "a Popover"]],
  Progress: [
    ["survey-form", "a progress bar"],
    ["guest-list-import", "a progress bar"],
  ],
  ScrollArea: [["activity-log-panel", "fixed-height ScrollArea"]],
  SegmentedControl: [["preferences-panel", "a segmented control"]],
  ReservationList: [["restaurant-reservations-board", "a ReservationList of the next arrivals"]],
  Select: [["survey-form", "a select for"]],
  Sidebar: [["manager-back-office", "a sidebar"]],
  Skeleton: [["loading-empty-states", "Skeleton loading placeholders"]],
  Slider: [["survey-form", "sliders for rating"]],
  SourceChip: [["cited-answer", "SourceChip"]],
  Stat: [
    ["analytics-dashboard", "a Stat for the headline figure"],
    ["sales-dashboard", "a Stat revenue headline"],
    ["metrics-ticker", "Stat counters"],
    ["manager-back-office", "headline numbers"],
  ],
  SplitScreenExit: [["secure-verification", "a SplitScreenExit transition"]],
  StatusLED: [["admin-dashboard", "system health indicators"]],
  Steps: [["registration-form", "Multi-step"]],
  Table: [
    ["sales-dashboard", "top products Table"],
    ["restaurant-reservations-board", "a Table of reservations"],
    ["pricing-page", "comparison table"],
    ["guest-list-import", "a table of the rows"],
  ],
  Tabs: [
    ["tabbed-settings-panel", "organized into tabs"],
    ["appointment-scheduler", "Tabs for the available days"],
  ],
  Tag: [["guest-list-import", "a short tag"]],
  TagsInput: [["menu-item-editor", "a tags field"]],
  TextArea: [
    ["survey-form", "a text area"],
    ["menu-item-editor", "a text area"],
  ],
  ThemeToggle: [["manager-back-office", "theme toggle"]],
  TimeSlots: [["appointment-scheduler", "available time slots"]],
  Timeline: [["timeline", "Activity timeline"]],
  Toggle: [
    ["preferences-panel", "a list of toggles"],
    ["settings-modal-flow", "Toggles and Inputs"],
  ],
  Tooltip: [["help-center-page", "help Tooltips"]],
  Tree: [["floor-plan-browser", "as a tree"]],
};

// Layout and typography primitives every generated screen is built from. No
// prompt names them, and none needs to.
const IMPLIED = ["Divider", "Stack", "Text"] as const;

// On the catalog, and no template prompt reaches for it. The audit doc gives
// the reason for each. Moving a name out of here means adding a REACHED claim.
const UNREACHED = [] as readonly string[];

// What #9655 set out to do: the gallery now asks for each of these, where
// before it asked for none of them.
const NEWLY_REACHED_9655 = [
  "CommandPalette",
  "ContextMenu",
  "FileUpload",
  "HoverCard",
  "ImageUpload",
  "Meter",
  "Progress",
  "SegmentedControl",
  "Sidebar",
  "Slider",
  "Tag",
  "TagsInput",
  "TextArea",
  "ThemeToggle",
  "Tree",
] as const;

const promptOf = (id: string) => TEMPLATES.find((t) => t.id === id)?.prompt;
const reaches = ([id, phrase]: Claim) =>
  promptOf(id)?.toLowerCase().includes(phrase.toLowerCase()) ?? false;

const claims = Object.entries(REACHED).flatMap(([component, list]) =>
  list.map(([id, phrase]) => [component, id, phrase] as const)
);

describe("TEMPLATES coverage of the offered catalog", () => {
  it("classifies every offered component exactly once", () => {
    const classified = [...Object.keys(REACHED), ...IMPLIED, ...UNREACHED];
    expect([...classified].sort()).toEqual([...catalog.componentNames].sort());
  });

  it.each(claims)("%s is reached by %s (%s)", (_component, id, phrase) => {
    expect(promptOf(id), `no template with id ${id}`).toBeDefined();
    expect(promptOf(id)?.toLowerCase()).toContain(phrase.toLowerCase());
  });

  it.each(NEWLY_REACHED_9655)("%s is reached by at least one template prompt", (component) => {
    expect((REACHED[component] ?? []).some(reaches)).toBe(true);
  });

  it("pins the coverage counts", () => {
    expect({
      catalog: catalog.componentNames.length,
      templates: TEMPLATES.length,
      covered: Object.keys(REACHED).length + IMPLIED.length,
      unreached: UNREACHED.length,
    }).toEqual({ catalog: 79, templates: 47, covered: 79, unreached: 0 });
  });

  it("keeps the audit doc on the same numbers and the same unreached list", () => {
    const doc = readFileSync(AUDIT_DOC, "utf8");
    const covered = Object.keys(REACHED).length + IMPLIED.length;
    expect(doc).toContain(`**${covered} of ${catalog.componentNames.length}**`);
    expect(doc).toContain(`**${TEMPLATES.length}** templates`);
    expect(doc).toContain(`Unreached (${UNREACHED.length}): ${UNREACHED.join(", ") || "none"}.`);
  });

  it("shows Listbox and DateRangePicker as reached in the audit doc, not as gaps", () => {
    const doc = readFileSync(AUDIT_DOC, "utf8");
    const row = (name: string) => doc.split("\n").find((l) => l.startsWith(`| ${name} `)) ?? "";
    expect(row("Listbox")).toContain("host-stand-sections");
    expect(row("DateRangePicker")).toMatch(/\| Yes\s+\|/);
    expect(row("DateRangePicker")).toContain("covers-report");
    expect(doc).not.toContain("A real gap");
  });

  it("shows LoyaltyCard and PaymentCard as reached in the audit doc", () => {
    const doc = readFileSync(AUDIT_DOC, "utf8");
    const row = (name: string) => doc.split("\n").find((l) => l.startsWith(`| ${name} `)) ?? "";
    expect(row("LoyaltyCard")).toMatch(/\| Yes \(#13794\)\s*\|/);
    expect(row("LoyaltyCard")).toContain("regulars-club-card");
    expect(row("PaymentCard")).toMatch(/\| Yes \(#13794\)\s*\|/);
    expect(row("PaymentCard")).toContain("deposit-card-preview");
  });
});

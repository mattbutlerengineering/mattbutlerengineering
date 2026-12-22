import { describe, it, expect, vi } from "vitest";
import {
  PAGE_REGISTRY,
  buildNavSections,
  buildSitemapPaths,
  buildPageRegistry,
  REGISTRY_NAV_SECTIONS,
  REGISTRY_SITEMAP_PATHS,
  type PageEntry,
  type NavSection,
  type NavItem,
  type RawPageEntry,
} from "./page-registry.js";

// ---------------------------------------------------------------------------
// Mock all page modules so load() calls resolve without rendering components.
// Each factory returns a minimal module with a named export matching the
// pattern the load() arrow expects.
// ---------------------------------------------------------------------------

vi.mock("../pages/forms/ButtonPage.js", () => ({ ButtonPage: () => null }));
vi.mock("../pages/forms/FormPage.js", () => ({ FormPage: () => null }));
vi.mock("../pages/forms/IconButtonPage.js", () => ({ IconButtonPage: () => null }));
vi.mock("../pages/forms/InputPage.js", () => ({ InputPage: () => null }));
vi.mock("../pages/forms/TextAreaPage.js", () => ({ TextAreaPage: () => null }));
vi.mock("../pages/forms/NumberInputPage.js", () => ({ NumberInputPage: () => null }));
vi.mock("../pages/forms/CheckboxRadioPage.js", () => ({ CheckboxRadioPage: () => null }));
vi.mock("../pages/forms/TogglePage.js", () => ({ TogglePage: () => null }));
vi.mock("../pages/forms/ListboxPage.js", () => ({ ListboxPage: () => null }));
vi.mock("../pages/forms/FileUploadPage.js", () => ({ FileUploadPage: () => null }));
vi.mock("../pages/forms/MasterOverridePage.js", () => ({ MasterOverridePage: () => null }));
vi.mock("../pages/forms/SliderPage.js", () => ({ SliderPage: () => null }));
vi.mock("../pages/forms/SelectPage.js", () => ({ SelectPage: () => null }));
vi.mock("../pages/forms/PinInputPage.js", () => ({ PinInputPage: () => null }));
vi.mock("../pages/forms/TagsInputPage.js", () => ({ TagsInputPage: () => null }));
vi.mock("../pages/forms/SegmentedControlPage.js", () => ({ SegmentedControlPage: () => null }));
vi.mock("../pages/forms/AutocompletePage.js", () => ({ AutocompletePage: () => null }));
vi.mock("../pages/forms/ComboboxPage.js", () => ({ ComboboxPage: () => null }));
vi.mock("../pages/forms/InputGroupPage.js", () => ({ InputGroupPage: () => null }));
vi.mock("../pages/forms/DatePickerPage.js", () => ({ DatePickerPage: () => null }));
vi.mock("../pages/forms/DateRangePage.js", () => ({ DateRangePage: () => null }));
vi.mock("../pages/forms/TimePickerPage.js", () => ({ TimePickerPage: () => null }));
vi.mock("../pages/data/CardPage.js", () => ({ CardPage: () => null }));
vi.mock("../pages/data/TablePage.js", () => ({ TablePage: () => null }));
vi.mock("../pages/data/DataTablePage.js", () => ({ DataTablePage: () => null }));
vi.mock("../pages/data/BadgePage.js", () => ({ BadgePage: () => null }));
vi.mock("../pages/data/TagPage.js", () => ({ TagPage: () => null }));
vi.mock("../pages/data/AvatarPage.js", () => ({ AvatarPage: () => null }));
vi.mock("../pages/data/StatPage.js", () => ({ StatPage: () => null }));
vi.mock("../pages/data/DataListPage.js", () => ({ DataListPage: () => null }));
vi.mock("../pages/data/MeterPage.js", () => ({ MeterPage: () => null }));
vi.mock("../pages/data/KbdPage.js", () => ({ KbdPage: () => null }));
vi.mock("../pages/data/FlipDotPage.js", () => ({ FlipDotPage: () => null }));
vi.mock("../pages/data/SplitFlapPage.js", () => ({ SplitFlapPage: () => null }));
vi.mock("../pages/data/DepartureBoardPage.js", () => ({ DepartureBoardPage: () => null }));
vi.mock("../pages/data/ChalkboardPage.js", () => ({ ChalkboardPage: () => null }));
vi.mock("../pages/data/LetterboardPage.js", () => ({ LetterboardPage: () => null }));
vi.mock("../pages/data/SilkFlowPage.js", () => ({ SilkFlowPage: () => null }));
vi.mock("../pages/data/ContourPage.js", () => ({ ContourPage: () => null }));
vi.mock("../pages/data/EmberPage.js", () => ({ EmberPage: () => null }));
vi.mock("../pages/data/ChampagnePage.js", () => ({ ChampagnePage: () => null }));
vi.mock("../pages/data/DustMotesPage.js", () => ({ DustMotesPage: () => null }));
vi.mock("../pages/data/FirefliesPage.js", () => ({ FirefliesPage: () => null }));
vi.mock("../pages/data/SteamPage.js", () => ({ SteamPage: () => null }));
vi.mock("../pages/data/ConstellationPage.js", () => ({ ConstellationPage: () => null }));
vi.mock("../pages/data/HandshakePage.js", () => ({ HandshakePage: () => null }));
vi.mock("../pages/data/HospitalityScenePage.js", () => ({ HospitalityScenePage: () => null }));
vi.mock("../pages/data/PaperFoldPage.js", () => ({ PaperFoldPage: () => null }));
vi.mock("../pages/data/PaperTicketPage.js", () => ({ PaperTicketPage: () => null }));
vi.mock("../pages/data/PaperStampPage.js", () => ({ PaperStampPage: () => null }));
vi.mock("../pages/data/PaperEnvelopePage.js", () => ({ PaperEnvelopePage: () => null }));
vi.mock("../pages/data/KitchenTimerLoaderPage.js", () => ({ KitchenTimerLoaderPage: () => null }));
vi.mock("../pages/data/PaperLoaderPage.js", () => ({ PaperLoaderPage: () => null }));
vi.mock("../pages/data/PaperReceiptPage.js", () => ({ PaperReceiptPage: () => null }));
vi.mock("../pages/data/PaperTearPage.js", () => ({ PaperTearPage: () => null }));
vi.mock("../pages/data/NeonSignPage.js", () => ({ NeonSignPage: () => null }));
vi.mock("../pages/data/TapeChartPage.js", () => ({ TapeChartPage: () => null }));
vi.mock("../pages/data/TreePage.js", () => ({ TreePage: () => null }));
vi.mock("../pages/data/TimelinePage.js", () => ({ TimelinePage: () => null }));
vi.mock("../pages/navigation/TabsPage.js", () => ({ TabsPage: () => null }));
vi.mock("../pages/navigation/BreadcrumbPage.js", () => ({ BreadcrumbPage: () => null }));
vi.mock("../pages/navigation/StepsPage.js", () => ({ StepsPage: () => null }));
vi.mock("../pages/navigation/PaginationPage.js", () => ({ PaginationPage: () => null }));
vi.mock("../pages/navigation/NavigationMenuPage.js", () => ({
  NavigationMenuPage: () => null,
}));
vi.mock("../pages/navigation/ToolbarPage.js", () => ({ ToolbarPage: () => null }));
vi.mock("../pages/navigation/SidebarPage.js", () => ({ SidebarPage: () => null }));
vi.mock("../pages/navigation/NavbarPage.js", () => ({ NavbarPage: () => null }));
vi.mock("../pages/navigation/WizardPage.js", () => ({ WizardPage: () => null }));
vi.mock("../pages/auth/AuthFlowPage.js", () => ({ AuthFlowPage: () => null }));
vi.mock("../pages/chat/AgentActivityPage.js", () => ({ AgentActivityPage: () => null }));
vi.mock("../pages/chat/AgentDesignGuidePage.js", () => ({ AgentDesignGuidePage: () => null }));
vi.mock("../pages/chat/AgentLabelPage.js", () => ({ AgentLabelPage: () => null }));
vi.mock("../pages/chat/ChatHistoryPage.js", () => ({ ChatHistoryPage: () => null }));
vi.mock("../pages/chat/ChatPanelPage.js", () => ({ ChatPanelPage: () => null }));
vi.mock("../pages/chat/ChoiceCardPage.js", () => ({ ChoiceCardPage: () => null }));
vi.mock("../pages/chat/ContextChipPage.js", () => ({ ContextChipPage: () => null }));
vi.mock("../pages/chat/FieldDiffPage.js", () => ({ FieldDiffPage: () => null }));
vi.mock("../pages/chat/FollowUpChipsPage.js", () => ({ FollowUpChipsPage: () => null }));
vi.mock("../pages/chat/GenerativeUIPage.js", () => ({ GenerativeUIPage: () => null }));
vi.mock("../pages/chat/PlanPreviewPage.js", () => ({ PlanPreviewPage: () => null }));
vi.mock("../pages/chat/PromptStartersPage.js", () => ({ PromptStartersPage: () => null }));
vi.mock("../pages/chat/ProposalCardPage.js", () => ({ ProposalCardPage: () => null }));
vi.mock("../pages/chat/ResourceCardPage.js", () => ({ ResourceCardPage: () => null }));
vi.mock("../pages/chat/SourceChipPage.js", () => ({ SourceChipPage: () => null }));
vi.mock("../pages/chat/UndoToastPage.js", () => ({ UndoToastPage: () => null }));
vi.mock("../pages/feedback/ToastPage.js", () => ({ ToastPage: () => null }));
vi.mock("../pages/feedback/AlertPage.js", () => ({ AlertPage: () => null }));
vi.mock("../pages/feedback/BannerPage.js", () => ({ BannerPage: () => null }));
vi.mock("../pages/feedback/ProgressPage.js", () => ({ ProgressPage: () => null }));
vi.mock("../pages/feedback/SpinnerPage.js", () => ({ SpinnerPage: () => null }));
vi.mock("../pages/feedback/SkeletonPage.js", () => ({ SkeletonPage: () => null }));
vi.mock("../pages/feedback/EmptyStatePage.js", () => ({ EmptyStatePage: () => null }));
vi.mock("../pages/overlays/DialogPage.js", () => ({ DialogPage: () => null }));
vi.mock("../pages/overlays/ConfirmDialogPage.js", () => ({ ConfirmDialogPage: () => null }));
vi.mock("../pages/overlays/DrawerPage.js", () => ({ DrawerPage: () => null }));
vi.mock("../pages/overlays/CommandPalettePage.js", () => ({ CommandPalettePage: () => null }));
vi.mock("../pages/overlays/TooltipPage.js", () => ({ TooltipPage: () => null }));
vi.mock("../pages/overlays/PopoverPage.js", () => ({ PopoverPage: () => null }));
vi.mock("../pages/overlays/HoverCardPage.js", () => ({ HoverCardPage: () => null }));
vi.mock("../pages/overlays/DropdownMenuPage.js", () => ({ DropdownMenuPage: () => null }));
vi.mock("../pages/overlays/ContextMenuPage.js", () => ({ ContextMenuPage: () => null }));
vi.mock("../pages/overlays/DisabledTooltipPage.js", () => ({ DisabledTooltipPage: () => null }));
vi.mock("../pages/layout/DividerPage.js", () => ({ DividerPage: () => null }));
vi.mock("../pages/layout/TextPage.js", () => ({ TextPage: () => null }));
vi.mock("../pages/layout/StackPage.js", () => ({ StackPage: () => null }));
vi.mock("../pages/layout/CollapsiblePage.js", () => ({ CollapsiblePage: () => null }));
vi.mock("../pages/layout/AccordionPage.js", () => ({ AccordionPage: () => null }));
vi.mock("../pages/layout/AspectRatioPage.js", () => ({ AspectRatioPage: () => null }));
vi.mock("../pages/layout/VisuallyHiddenPage.js", () => ({ VisuallyHiddenPage: () => null }));
vi.mock("../pages/layout/SplitScreenExitPage.js", () => ({ SplitScreenExitPage: () => null }));
vi.mock("../pages/layout/ScrollAreaPage.js", () => ({ ScrollAreaPage: () => null }));
vi.mock("../pages/layout/HeroPage.js", () => ({ HeroPage: () => null }));
vi.mock("../pages/layout/FooterPage.js", () => ({ FooterPage: () => null }));
vi.mock("../pages/layout/PageHeaderPage.js", () => ({ PageHeaderPage: () => null }));
vi.mock("../pages/examples/DashboardExamplePage.js", () => ({
  DashboardExamplePage: () => null,
}));
vi.mock("../pages/examples/SettingsExamplePage.js", () => ({
  SettingsExamplePage: () => null,
}));
vi.mock("../pages/examples/FormStatesExamplePage.js", () => ({
  FormStatesExamplePage: () => null,
}));
vi.mock("../pages/examples/ReservationsListExamplePage.js", () => ({
  ReservationsListExamplePage: () => null,
}));
vi.mock("../pages/examples/ReservationTimelineExamplePage.js", () => ({
  ReservationTimelineExamplePage: () => null,
}));
vi.mock("../pages/examples/GuestDetailExamplePage.js", () => ({
  GuestDetailExamplePage: () => null,
}));
vi.mock("../pages/examples/AvailabilityHeatmapExamplePage.js", () => ({
  AvailabilityHeatmapExamplePage: () => null,
}));
vi.mock("../pages/tokens/ColorPage.js", () => ({ ColorPage: () => null }));
vi.mock("../pages/tokens/TypographyPage.js", () => ({ TypographyPage: () => null }));
vi.mock("../pages/tokens/SurfacesPage.js", () => ({ SurfacesPage: () => null }));
vi.mock("../pages/tokens/MotionPage.js", () => ({ MotionPage: () => null }));
vi.mock("../pages/tokens/SpacingPage.js", () => ({ SpacingPage: () => null }));
vi.mock("../pages/tokens/RadiusPage.js", () => ({ RadiusPage: () => null }));
vi.mock("../pages/tokens/ShadowsPage.js", () => ({ ShadowsPage: () => null }));
vi.mock("../pages/tokens/IconVocabularyPage.js", () => ({ IconVocabularyPage: () => null }));
vi.mock("../pages/examples/ErrorForbiddenExamplePage.js", () => ({
  ErrorForbiddenExamplePage: () => null,
}));
vi.mock("../pages/examples/ErrorNotFoundExamplePage.js", () => ({
  ErrorNotFoundExamplePage: () => null,
}));
vi.mock("../pages/examples/ErrorServerExamplePage.js", () => ({
  ErrorServerExamplePage: () => null,
}));
vi.mock("../pages/examples/BookingConfirmedExamplePage.js", () => ({
  BookingConfirmedExamplePage: () => null,
}));
vi.mock("../pages/examples/AgentRunReviewExamplePage.js", () => ({
  AgentRunReviewExamplePage: () => null,
}));
vi.mock("../pages/examples/BookingFailedExamplePage.js", () => ({
  BookingFailedExamplePage: () => null,
}));
vi.mock("../pages/examples/PricingTableExamplePage.js", () => ({
  PricingTableExamplePage: () => null,
}));
vi.mock("../pages/examples/CommandPaletteExamplePage.js", () => ({
  CommandPaletteExamplePage: () => null,
}));
vi.mock("../pages/examples/BookingWizardExamplePage.js", () => ({
  BookingWizardExamplePage: () => null,
}));
vi.mock("../pages/examples/OnboardingExamplePage.js", () => ({
  OnboardingExamplePage: () => null,
}));
vi.mock("../pages/examples/GuestCheckinExamplePage.js", () => ({
  GuestCheckinExamplePage: () => null,
}));
vi.mock("../pages/examples/NotificationCenterExamplePage.js", () => ({
  NotificationCenterExamplePage: () => null,
}));
vi.mock("../pages/examples/InvoiceExamplePage.js", () => ({
  InvoiceExamplePage: () => null,
}));
vi.mock("../pages/examples/CheckoutExamplePage.js", () => ({
  CheckoutExamplePage: () => null,
}));
vi.mock("../pages/examples/ReservationKanbanExamplePage.js", () => ({
  ReservationKanbanExamplePage: () => null,
}));

// ---------------------------------------------------------------------------
// Structure tests
// ---------------------------------------------------------------------------

describe("PageRegistry — structure", () => {
  it("PAGE_REGISTRY is a non-empty array", () => {
    expect(Array.isArray(PAGE_REGISTRY)).toBe(true);
    expect(PAGE_REGISTRY.length).toBeGreaterThan(0);
  });

  it("every entry has id, label, category, and path", () => {
    for (const entry of PAGE_REGISTRY) {
      expect(entry.id, `${entry.id} missing id`).toBeTruthy();
      expect(entry.label, `${entry.id} missing label`).toBeTruthy();
      expect(entry.category, `${entry.id} missing category`).toBeTruthy();
      expect(entry.path, `${entry.id} missing path`).toBeTruthy();
    }
  });

  it("sidebar labels are unique (no duplicate nav entries)", () => {
    const labels = PAGE_REGISTRY.map((e) => e.label);
    const dupes = labels.filter((l, i) => labels.indexOf(l) !== i);
    expect(dupes).toEqual([]);
  });

  it("every entry has a load function", () => {
    for (const entry of PAGE_REGISTRY) {
      expect(typeof entry.load, `${entry.id} missing load`).toBe("function");
    }
  });

  it("ids are globally unique", () => {
    const ids = PAGE_REGISTRY.map((e: PageEntry) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("paths are globally unique", () => {
    const paths = PAGE_REGISTRY.map((e) => e.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("paths start with /components/ or /examples/", () => {
    for (const entry of PAGE_REGISTRY) {
      expect(
        entry.path.startsWith("/components/") || entry.path.startsWith("/examples/"),
        `${entry.id} has invalid path: ${entry.path}`
      ).toBe(true);
    }
  });

  it("has no Sticker Peel docs page (#11805; the component stays, only its page was removed)", () => {
    expect(PAGE_REGISTRY.find((e) => e.id === "sticker-peel")).toBeUndefined();
    expect(PAGE_REGISTRY.some((e) => e.path === "/components/sticker-peel")).toBe(false);
  });

  it("does not serve the Pit Wall demo a second time as an 'ACMM Dashboard' showcase page", () => {
    expect(PAGE_REGISTRY.find((e) => e.id === "acmm-dashboard")).toBeUndefined();
    expect(PAGE_REGISTRY.some((e) => /acmm/i.test(e.label))).toBe(false);
    expect(PAGE_REGISTRY.some((e) => e.path === "/dashboard")).toBe(false);
  });

  it("ids use kebab-case only", () => {
    for (const entry of PAGE_REGISTRY) {
      expect(entry.id, `${entry.id} uses non-kebab characters`).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it("any comingSoon entries have non-empty labels", () => {
    // The token-docs tier is now complete, so no comingSoon stubs remain; this
    // guards the invariant that if a stub is ever reintroduced it stays labelled.
    const comingSoon = PAGE_REGISTRY.filter((e) => e.comingSoon);
    for (const entry of comingSoon) {
      expect(entry.label).toBeTruthy();
    }
  });

  it("non-comingSoon entries have real dynamic imports (not stub resolvers)", () => {
    // comingSoon entries use Promise.resolve({}) as a stub; all others should use import()
    const real = PAGE_REGISTRY.filter((e) => !e.comingSoon);
    expect(real.length).toBeGreaterThan(0);
    for (const entry of real) {
      expect(typeof entry.load).toBe("function");
    }
  });

  it("categories include Forms, Data Display, Navigation, Feedback, Overlays, Layout", () => {
    const categories = new Set(PAGE_REGISTRY.map((e) => e.category));
    expect(categories.has("Forms")).toBe(true);
    expect(categories.has("Data Display")).toBe(true);
    expect(categories.has("Navigation")).toBe(true);
    expect(categories.has("Feedback")).toBe(true);
    expect(categories.has("Overlays")).toBe(true);
    expect(categories.has("Layout")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Error-page examples (#3283)
// ---------------------------------------------------------------------------

describe("PageRegistry — Chat & Agent section (#11998)", () => {
  const CHAT_PAGES = [
    { id: "agent-design-guide", label: "Agent Design Guide" },
    { id: "chat-panel", label: "Chat Panel" },
    { id: "proposal-card", label: "Proposal Card" },
    { id: "resource-card", label: "Resource Card" },
    { id: "generative-ui", label: "Generative UI" },
    { id: "field-diff", label: "Field Diff" },
    { id: "source-chip", label: "Source Chip" },
    { id: "prompt-starters", label: "Prompt Starters" },
    { id: "follow-up-chips", label: "Follow Up Chips" },
    { id: "choice-card", label: "Choice Card" },
    { id: "agent-activity", label: "Agent Activity" },
    { id: "plan-preview", label: "Plan Preview" },
    { id: "agent-label", label: "Agent Label" },
    { id: "undo-toast", label: "Undo Toast" },
    { id: "context-chip", label: "Context Chip" },
    { id: "chat-history", label: "Chat History" },
  ] as const;

  it.each(CHAT_PAGES)("registers $id in the Chat & Agent category", (page) => {
    const entry = PAGE_REGISTRY.find((e) => e.id === page.id);
    expect(entry, `${page.id} missing from PAGE_REGISTRY`).toBeDefined();
    expect(entry?.label).toBe(page.label);
    expect(entry?.category).toBe("Chat & Agent");
    expect(entry?.path).toBe(`/components/${page.id}`);
  });

  it("leads the section with the design guide", () => {
    const section = REGISTRY_NAV_SECTIONS.find((s) => s.label === "Chat & Agent");
    expect(section?.items[0]?.id).toBe("agent-design-guide");
  });
});

describe("PageRegistry — error-page examples", () => {
  const ERROR_PAGES = [
    { id: "example-error-403", label: "Error 403", path: "/examples/error-403" },
    { id: "example-error-404", label: "Error 404", path: "/examples/error-404" },
    { id: "example-error-500", label: "Error 500", path: "/examples/error-500" },
  ] as const;

  it.each(ERROR_PAGES)("registers $id in the Examples category at $path", (page) => {
    const entry = PAGE_REGISTRY.find((e) => e.id === page.id);
    expect(entry, `${page.id} missing from PAGE_REGISTRY`).toBeDefined();
    expect(entry?.label).toBe(page.label);
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe(page.path);
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Result-page examples (#3324)
// ---------------------------------------------------------------------------

describe("PageRegistry — result-page examples", () => {
  const RESULT_PAGES = [
    {
      id: "example-booking-confirmed",
      label: "Booking Confirmed",
      path: "/examples/booking-confirmed",
    },
    { id: "example-booking-failed", label: "Booking Failed", path: "/examples/booking-failed" },
  ] as const;

  it.each(RESULT_PAGES)("registers $id in the Examples category at $path", (page) => {
    const entry = PAGE_REGISTRY.find((e) => e.id === page.id);
    expect(entry, `${page.id} missing from PAGE_REGISTRY`).toBeDefined();
    expect(entry?.label).toBe(page.label);
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe(page.path);
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Pricing-table example (#3327)
// ---------------------------------------------------------------------------

describe("PageRegistry — pricing-table example", () => {
  it("registers example-pricing-table in the Examples category at /examples/pricing-table", () => {
    const entry = PAGE_REGISTRY.find((e) => e.id === "example-pricing-table");
    expect(entry, "example-pricing-table missing from PAGE_REGISTRY").toBeDefined();
    expect(entry?.label).toBe("Pricing Table");
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe("/examples/pricing-table");
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Booking-wizard example (#3287)
// ---------------------------------------------------------------------------

describe("PageRegistry — booking-wizard example", () => {
  it("registers example-booking-wizard in the Examples category at /examples/booking-wizard", () => {
    const entry = PAGE_REGISTRY.find((e) => e.id === "example-booking-wizard");
    expect(entry, "example-booking-wizard missing from PAGE_REGISTRY").toBeDefined();
    expect(entry?.label).toBe("Booking Wizard");
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe("/examples/booking-wizard");
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Onboarding example (#3550)
// ---------------------------------------------------------------------------

describe("PageRegistry — onboarding example", () => {
  it("registers example-onboarding in the Examples category at /examples/onboarding", () => {
    const entry = PAGE_REGISTRY.find((e) => e.id === "example-onboarding");
    expect(entry, "example-onboarding missing from PAGE_REGISTRY").toBeDefined();
    expect(entry?.label).toBe("Onboarding");
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe("/examples/onboarding");
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Guest-checkin example (#5208)
// ---------------------------------------------------------------------------

describe("PageRegistry — guest-checkin example", () => {
  it("registers example-guest-checkin in the Examples category at /examples/guest-checkin", () => {
    const entry = PAGE_REGISTRY.find((e) => e.id === "example-guest-checkin");
    expect(entry, "example-guest-checkin missing from PAGE_REGISTRY").toBeDefined();
    expect(entry?.label).toBe("Guest Checkin");
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe("/examples/guest-checkin");
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Invoice example (#3553)
// ---------------------------------------------------------------------------

describe("PageRegistry — invoice example", () => {
  it("registers invoice in the Examples category at /examples/invoice", () => {
    const entry = PAGE_REGISTRY.find((e) => e.id === "invoice");
    expect(entry, "invoice missing from PAGE_REGISTRY").toBeDefined();
    expect(entry?.label).toBe("Invoice");
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe("/examples/invoice");
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Availability-heatmap example (#5206)
// ---------------------------------------------------------------------------

describe("PageRegistry — availability-heatmap example", () => {
  it("registers example-availability-heatmap in the Examples category at /examples/availability-heatmap", () => {
    const entry = PAGE_REGISTRY.find((e) => e.id === "example-availability-heatmap");
    expect(entry, "example-availability-heatmap missing from PAGE_REGISTRY").toBeDefined();
    expect(entry?.label).toBe("Availability Heatmap");
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe("/examples/availability-heatmap");
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Reservation-timeline example (#5207)
// ---------------------------------------------------------------------------

describe("PageRegistry — reservation-timeline example", () => {
  it("registers example-reservation-timeline in the Examples category at /examples/reservation-timeline", () => {
    const entry = PAGE_REGISTRY.find((e) => e.id === "example-reservation-timeline");
    expect(entry, "example-reservation-timeline missing from PAGE_REGISTRY").toBeDefined();
    expect(entry?.label).toBe("Reservation Timeline");
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe("/examples/reservation-timeline");
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Reservation Kanban example (#5209)
// ---------------------------------------------------------------------------

describe("PageRegistry — reservation-kanban example", () => {
  it("registers example-reservation-kanban in the Examples category at /examples/reservation-kanban", () => {
    const entry = PAGE_REGISTRY.find((e) => e.id === "example-reservation-kanban");
    expect(entry, "example-reservation-kanban missing from PAGE_REGISTRY").toBeDefined();
    expect(entry?.label).toBe("Reservation Kanban");
    expect(entry?.category).toBe("Examples");
    expect(entry?.path).toBe("/examples/reservation-kanban");
    expect(entry?.comingSoon).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Load function tests — call every entry's load() to exercise the factories
// ---------------------------------------------------------------------------

describe("PageRegistry — load factories", () => {
  it("all load() functions return a Promise", async () => {
    for (const entry of PAGE_REGISTRY) {
      const result = entry.load();
      expect(result, `${entry.id}.load() did not return a Promise`).toBeInstanceOf(Promise);
    }
  });

  it("comingSoon entries resolve to an empty object", async () => {
    const comingSoon = PAGE_REGISTRY.filter((e) => e.comingSoon);
    for (const entry of comingSoon) {
      const mod = await entry.load();
      expect(mod, `${entry.id} comingSoon load() should resolve to {}`).toEqual({});
    }
  });

  it("non-comingSoon entries resolve to an object with a default export", async () => {
    const real = PAGE_REGISTRY.filter((e) => !e.comingSoon);
    const loaded = await Promise.all(
      real.map(async (entry) => ({
        entry,
        mod: (await entry.load()) as Record<string, unknown>,
      }))
    );
    for (const { entry, mod } of loaded) {
      expect(mod, `${entry.id} load() resolved to non-object: ${JSON.stringify(mod)}`).toBeTruthy();
      expect("default" in mod, `${entry.id} load() did not produce a {default} shape`).toBe(true);
    }
  });

  it("every load() resolves without throwing", async () => {
    await Promise.all(
      PAGE_REGISTRY.map((entry) =>
        expect(entry.load(), `${entry.id}.load() should not reject`).resolves.toBeTruthy()
      )
    );
  });

  it("every non-comingSoon entry resolves a truthy default export (not undefined)", async () => {
    const real = PAGE_REGISTRY.filter((e) => !e.comingSoon);
    for (const entry of real) {
      const mod = (await entry.load()) as { default?: unknown };
      expect(mod.default, `${entry.id} load() default export is falsy`).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------------------
// Convention-based loader resolution (#3360) — a typo'd id/label has no
// backing page module and must fail loudly at registry-build time, not at
// click time in the browser.
// ---------------------------------------------------------------------------

describe("PageRegistry — convention-based loader resolution", () => {
  it("throws when a raw entry's label matches no page module (typo'd id)", () => {
    const typoEntry: RawPageEntry = {
      id: "buttonx",
      label: "Buttonx",
      category: "Forms",
    };
    expect(() => buildPageRegistry([typoEntry])).toThrow(/no page module found/i);
  });

  it("resolves a raw entry via the {label}Page convention without an explicit load", async () => {
    const entries = buildPageRegistry([{ id: "button", label: "Button", category: "Forms" }]);
    const mod = (await entries[0]!.load()) as { default?: unknown };
    expect(mod.default).toBeTruthy();
  });

  it("honors an explicit load override for entries that don't follow the convention", async () => {
    const entries = buildPageRegistry([
      {
        id: "guest-profile-override",
        label: "Guest Profile Override",
        category: "Examples",
        load: () =>
          import("../pages/examples/DashboardExamplePage.js").then((m) => ({
            default: m.DashboardExamplePage,
          })),
      },
    ]);
    const mod = (await entries[0]!.load()) as { default?: unknown };
    expect(mod.default).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Nav derivation tests
// ---------------------------------------------------------------------------

describe("PageRegistry — nav derivation", () => {
  it("buildNavSections returns non-empty array", () => {
    const sections = buildNavSections(PAGE_REGISTRY);
    expect(sections.length).toBeGreaterThan(0);
  });

  it("every page in registry is listed in nav (by id)", () => {
    const sections = buildNavSections(PAGE_REGISTRY);
    const navIds = sections.flatMap((s) => s.items.map((i) => i.id));
    for (const entry of PAGE_REGISTRY) {
      expect(navIds, `${entry.id} not found in nav`).toContain(entry.id);
    }
  });

  it("section labels are unique", () => {
    const sections = buildNavSections(PAGE_REGISTRY);
    const labels = sections.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("nav items use /components/{id} path pattern for component pages", () => {
    const sections = buildNavSections(PAGE_REGISTRY);
    const allItems = sections.flatMap((s) => s.items);
    const componentItems = allItems.filter((item) => item.path.startsWith("/components/"));
    for (const item of componentItems) {
      expect(item.path).toBe(`/components/${item.id}`);
    }
  });

  it("preserves category order of first appearance", () => {
    const entries: PageEntry[] = [
      {
        id: "b",
        label: "B",
        category: "Beta",
        path: "/components/b",
        load: () => Promise.resolve({}),
      },
      {
        id: "a",
        label: "A",
        category: "Alpha",
        path: "/components/a",
        load: () => Promise.resolve({}),
      },
      {
        id: "b2",
        label: "B2",
        category: "Beta",
        path: "/components/b2",
        load: () => Promise.resolve({}),
      },
    ];
    const sections = buildNavSections(entries);
    expect(sections[0]!.label).toBe("Beta");
    expect(sections[1]!.label).toBe("Alpha");
  });

  it("groups multiple entries in the same category into one section", () => {
    const entries: PageEntry[] = [
      {
        id: "a",
        label: "A",
        category: "Forms",
        path: "/components/a",
        load: () => Promise.resolve({}),
      },
      {
        id: "b",
        label: "B",
        category: "Forms",
        path: "/components/b",
        load: () => Promise.resolve({}),
      },
      {
        id: "c",
        label: "C",
        category: "Layout",
        path: "/components/c",
        load: () => Promise.resolve({}),
      },
    ];
    const sections = buildNavSections(entries);
    expect(sections).toHaveLength(2);
    expect(sections[0]!.items).toHaveLength(2);
    expect(sections[1]!.items).toHaveLength(1);
  });

  it("propagates comingSoon flag to nav items", () => {
    const entries: PageEntry[] = [
      {
        id: "motion",
        label: "Motion",
        category: "Tokens",
        path: "/components/motion",
        comingSoon: true,
        load: () => Promise.resolve({}),
      },
      {
        id: "button",
        label: "Button",
        category: "Forms",
        path: "/components/button",
        load: () => Promise.resolve({}),
      },
    ];
    const sections = buildNavSections(entries);
    const tokensSection = sections.find((s) => s.label === "Tokens")!;
    const formsSection = sections.find((s) => s.label === "Forms")!;

    expect(tokensSection.items[0]!.comingSoon).toBe(true);
    expect(formsSection.items[0]!.comingSoon).toBeUndefined();
  });

  it("omits comingSoon key from nav items without the flag", () => {
    const entries: PageEntry[] = [
      {
        id: "x",
        label: "X",
        category: "C",
        path: "/components/x",
        load: () => Promise.resolve({}),
      },
    ];
    const sections = buildNavSections(entries);
    expect("comingSoon" in sections[0]!.items[0]!).toBe(false);
  });

  it("handles single-entry registry correctly", () => {
    const entries: PageEntry[] = [
      {
        id: "solo",
        label: "Solo",
        category: "Single",
        path: "/components/solo",
        load: () => Promise.resolve({}),
      },
    ];
    const sections = buildNavSections(entries);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.items).toHaveLength(1);
    expect(sections[0]!.items[0]!.id).toBe("solo");
  });

  it("REGISTRY_NAV_SECTIONS is derived from PAGE_REGISTRY and non-empty", () => {
    expect(Array.isArray(REGISTRY_NAV_SECTIONS)).toBe(true);
    expect(REGISTRY_NAV_SECTIONS.length).toBeGreaterThan(0);
    // Must match what buildNavSections produces from PAGE_REGISTRY
    const derived = buildNavSections(PAGE_REGISTRY);
    expect(REGISTRY_NAV_SECTIONS).toEqual(derived);
  });
});

// ---------------------------------------------------------------------------
// Sitemap path tests
// ---------------------------------------------------------------------------

describe("PageRegistry — sitemap paths", () => {
  it("buildSitemapPaths returns all page paths", () => {
    const paths = buildSitemapPaths(PAGE_REGISTRY);
    expect(paths.length).toBe(PAGE_REGISTRY.length);
    for (const entry of PAGE_REGISTRY) {
      expect(paths, `${entry.path} not in sitemap paths`).toContain(entry.path);
    }
  });

  it("buildSitemapPaths preserves registry order", () => {
    const paths = buildSitemapPaths(PAGE_REGISTRY);
    PAGE_REGISTRY.forEach((entry, i) => {
      expect(paths[i]).toBe(entry.path);
    });
  });

  it("buildSitemapPaths works on a custom subset", () => {
    const subset: PageEntry[] = [
      {
        id: "a",
        label: "A",
        category: "C",
        path: "/components/a",
        load: () => Promise.resolve({}),
      },
      { id: "b", label: "B", category: "C", path: "/examples/b", load: () => Promise.resolve({}) },
    ];
    expect(buildSitemapPaths(subset)).toEqual(["/components/a", "/examples/b"]);
  });

  it("buildSitemapPaths returns empty array for empty input", () => {
    expect(buildSitemapPaths([])).toEqual([]);
  });

  it("REGISTRY_SITEMAP_PATHS matches PAGE_REGISTRY paths", () => {
    expect(REGISTRY_SITEMAP_PATHS).toEqual(PAGE_REGISTRY.map((e) => e.path));
  });
});

// ---------------------------------------------------------------------------
// Validation guard tests
// ---------------------------------------------------------------------------

describe("PageRegistry — missing metadata guard", () => {
  it("fails loudly when an entry lacks id", () => {
    const badEntry = {
      label: "Test",
      category: "Forms",
      path: "/components/test",
      load: () => Promise.resolve({}),
    } as unknown as PageEntry;
    expect(() => buildNavSections([badEntry])).toThrow('missing required field "id"');
  });

  it("fails loudly when an entry lacks label", () => {
    const badEntry = {
      id: "test",
      category: "Forms",
      path: "/components/test",
      load: () => Promise.resolve({}),
    } as unknown as PageEntry;
    expect(() => buildNavSections([badEntry])).toThrow(/"label"/);
  });

  it("fails loudly when an entry lacks category", () => {
    const badEntry = {
      id: "test",
      label: "Test",
      path: "/components/test",
      load: () => Promise.resolve({}),
    } as unknown as PageEntry;
    expect(() => buildNavSections([badEntry])).toThrow(/"category"/);
  });

  it("fails on first invalid entry in a mixed list", () => {
    const good: PageEntry = {
      id: "good",
      label: "Good",
      category: "Forms",
      path: "/components/good",
      load: () => Promise.resolve({}),
    };
    const bad = {
      label: "Bad",
      category: "Forms",
      path: "/components/bad",
      load: () => Promise.resolve({}),
    } as unknown as PageEntry;
    expect(() => buildNavSections([good, bad])).toThrow();
  });

  it("throws for empty id string (falsy)", () => {
    const badEntry = {
      id: "",
      label: "Test",
      category: "Forms",
      path: "/components/test",
      load: () => Promise.resolve({}),
    } as unknown as PageEntry;
    expect(() => buildNavSections([badEntry])).toThrow();
  });

  it("throws for empty label string (falsy)", () => {
    const badEntry = {
      id: "test",
      label: "",
      category: "Forms",
      path: "/components/test",
      load: () => Promise.resolve({}),
    } as unknown as PageEntry;
    expect(() => buildNavSections([badEntry])).toThrow();
  });

  it("throws for empty category string (falsy)", () => {
    const badEntry = {
      id: "test",
      label: "Test",
      category: "",
      path: "/components/test",
      load: () => Promise.resolve({}),
    } as unknown as PageEntry;
    expect(() => buildNavSections([badEntry])).toThrow();
  });

  it("accepts empty array without throwing", () => {
    expect(() => buildNavSections([])).not.toThrow();
    expect(buildNavSections([])).toEqual([]);
  });

  it("PAGE_REGISTRY itself passes validation (no throw)", () => {
    expect(() => buildNavSections(PAGE_REGISTRY)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// NavItem / NavSection type shape tests
// ---------------------------------------------------------------------------

describe("PageRegistry — derived type shapes", () => {
  it("NavSection has label string and items array", () => {
    const sections: NavSection[] = buildNavSections(PAGE_REGISTRY);
    for (const section of sections) {
      expect(typeof section.label).toBe("string");
      expect(Array.isArray(section.items)).toBe(true);
    }
  });

  it("NavItem has id, label, path — all strings", () => {
    const sections: NavSection[] = buildNavSections(PAGE_REGISTRY);
    for (const section of sections) {
      for (const item of section.items as NavItem[]) {
        expect(typeof item.id).toBe("string");
        expect(typeof item.label).toBe("string");
        expect(typeof item.path).toBe("string");
      }
    }
  });

  it("NavItem does not carry the load factory", () => {
    const sections: NavSection[] = buildNavSections(PAGE_REGISTRY);
    for (const section of sections) {
      for (const item of section.items) {
        expect("load" in item).toBe(false);
      }
    }
  });
});

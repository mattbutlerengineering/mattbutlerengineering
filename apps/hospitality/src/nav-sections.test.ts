import { afterEach, describe, it, expect } from "vitest";
import esMX from "./i18n/catalogs/es-MX.json";
import { localeRuntime } from "./i18n/runtime.js";
import { buildNavSections, sectionLabelForSegment } from "./nav-sections.js";
import type { VenueReadiness } from "./hooks/useVenueReadiness.js";

/* ── Fixtures ───────────────────────────────────────────────── */

const NO_VENUE_READINESS: VenueReadiness = {
  status: "no-venue",
  completedSteps: [],
  nextStep: null,
  progress: 0,
};

const SETUP_READINESS: VenueReadiness = {
  status: "setup",
  completedSteps: ["onboarding"],
  nextStep: "operating-hours",
  progress: 33,
};

const OPERATIONAL_READINESS: VenueReadiness = {
  status: "operational",
  completedSteps: ["onboarding", "operating-hours", "floor-plan"],
  nextStep: null,
  progress: 100,
};

/* ── Tests ──────────────────────────────────────────────────── */

describe("buildNavSections", () => {
  describe("default t", () => {
    afterEach(async () => {
      await localeRuntime.i18n.changeLanguage("en-US");
    });

    it("follows the dashboard locale when no t is passed", async () => {
      localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
      await localeRuntime.i18n.changeLanguage("es-MX");

      const sections = buildNavSections(OPERATIONAL_READINESS, false);
      const account = sections.find((s) => s.items.some((i) => i.id === "profile"));

      expect(account?.label).toBe(esMX.nav.sections.account);
      expect(account?.label).not.toBe("Account");
    });
  });

  describe("setup readiness", () => {
    it("returns a 'Get Started' section holding one Availability item with the progress count", () => {
      const sections = buildNavSections(SETUP_READINESS, false);
      const getStarted = sections.find((s) => s.label === "Get Started");

      expect(getStarted).toBeDefined();
      expect(getStarted!.items).toEqual([
        {
          id: "availability",
          label: "Availability",
          action: { type: "route", path: "/availability" },
          badge: "1 of 3",
          resource: "availability",
        },
      ]);
    });

    it("links the chat page while the venue is still in setup (#15209)", () => {
      const chat = buildNavSections(SETUP_READINESS, false)
        .flatMap((s) => s.items)
        .find((i) => i.id === "chat");
      expect(chat?.action).toEqual({ type: "route", path: "/chat" });
    });

    it("counts completed steps, and never locks an item", () => {
      const none = buildNavSections(NO_VENUE_READINESS, false).flatMap((s) => s.items);
      expect(none.find((i) => i.id === "availability")?.badge).toBe("0 of 3");

      const two = buildNavSections(
        { ...SETUP_READINESS, completedSteps: ["onboarding", "operating-hours"] },
        false
      ).flatMap((s) => s.items);
      expect(two.find((i) => i.id === "availability")?.badge).toBe("2 of 3");

      for (const item of [...none, ...two]) {
        expect(item).not.toHaveProperty("disabled");
        expect(item).not.toHaveProperty("stepStatus");
      }
    });

    it("drops the three step items and Floor Plans", () => {
      const ids = buildNavSections(SETUP_READINESS, false).flatMap((s) => s.items.map((i) => i.id));
      expect(ids).not.toContain("setup-onboarding");
      expect(ids).not.toContain("setup-operating-hours");
      expect(ids).not.toContain("setup-floor-plan");
      expect(ids).not.toContain("floor-plans");
    });

    it("includes Account section", () => {
      const sections = buildNavSections(SETUP_READINESS, false);
      const account = sections.find((s) => s.label === "Account");
      expect(account).toBeDefined();
    });
  });

  describe("Terminology link (#10110)", () => {
    it("links the Terminology page from Account in both readiness states", () => {
      for (const readiness of [SETUP_READINESS, OPERATIONAL_READINESS]) {
        const account = buildNavSections(readiness, false).find((s) =>
          s.items.some((i) => i.id === "profile")
        );
        const item = account?.items.find((i) => i.id === "terminology");
        expect(item?.label).toBe("Terminology");
        expect(item?.action).toEqual({ type: "route", path: "/terminology" });
      }
    });
  });

  describe("same destination, same label in both readiness states", () => {
    it("shows one 'Availability' item at the hub before and after launch, and no map", () => {
      const items = (r: VenueReadiness) => buildNavSections(r, false).flatMap((s) => s.items);
      const find = (r: VenueReadiness) =>
        items(r).filter((i) => i.action.type === "route" && i.action.path === "/availability");
      const before = find(SETUP_READINESS);
      const after = find(OPERATIONAL_READINESS);
      expect(before.map((i) => [i.id, i.label])).toEqual([["availability", "Availability"]]);
      expect(after.map((i) => [i.id, i.label])).toEqual([["availability", "Availability"]]);
      expect(after[0]).not.toHaveProperty("badge");
      for (const r of [SETUP_READINESS, OPERATIONAL_READINESS]) {
        expect(items(r).map((i) => i.label)).not.toContain("Availability map");
      }
    });
  });

  describe("operational readiness", () => {
    it("groups the operational nav: Dashboard and Chat, Tonight, Guests & insights, Manage", () => {
      const sections = buildNavSections(OPERATIONAL_READINESS, false);
      expect(sections.map((s) => [s.label, s.items.map((i) => i.id)])).toEqual([
        [undefined, ["home", "chat"]],
        ["Tonight", ["briefing", "timeline", "reservations", "waitlist", "host"]],
        ["Guests & insights", ["guests", "night", "activity"]],
        ["Manage", ["availability", "menus", "booking-widget"]],
        ["Account", ["profile", "settings", "terminology"]],
      ]);
    });

    it("gives every labelled group a stable, locale-independent id", () => {
      const ids = buildNavSections(OPERATIONAL_READINESS, true)
        .filter((s) => s.label)
        .map((s) => s.id);
      expect(ids).toEqual(["Tonight", "Guests & insights", "Manage", "Account", "Admin"]);
    });

    it("includes a Manage section", () => {
      const sections = buildNavSections(OPERATIONAL_READINESS, false);
      const manage = sections.find((s) => s.label === "Manage");
      expect(manage).toBeDefined();
      expect(manage!.items.length).toBeGreaterThan(0);
    });

    it("lists one Availability item in Manage, with no map and no Floor Plans item", () => {
      const manage = buildNavSections(OPERATIONAL_READINESS, false).find(
        (s) => s.label === "Manage"
      )!;
      expect(manage.items.map((i) => i.id)).toEqual(["availability", "menus", "booking-widget"]);
      expect(manage.items.map((i) => i.label)).toEqual(["Availability", "Menus", "Booking Widget"]);
    });

    it("includes an Account section", () => {
      const sections = buildNavSections(OPERATIONAL_READINESS, false);
      const account = sections.find((s) => s.label === "Account");
      expect(account).toBeDefined();
    });

    it("does not include a 'Get Started' section", () => {
      const sections = buildNavSections(OPERATIONAL_READINESS, false);
      const getStarted = sections.find((s) => s.label === "Get Started");
      expect(getStarted).toBeUndefined();
    });
  });

  describe("no-venue readiness", () => {
    it("returns a 'Get Started' section", () => {
      const sections = buildNavSections(NO_VENUE_READINESS, false);
      const getStarted = sections.find((s) => s.label === "Get Started");
      expect(getStarted).toBeDefined();
    });

    it("does not include a Manage section", () => {
      const sections = buildNavSections(NO_VENUE_READINESS, false);
      const manage = sections.find((s) => s.label === "Manage");
      expect(manage).toBeUndefined();
    });
  });

  describe("utility groups sit at the end", () => {
    it("marks Account and Admin placement 'end' in every readiness state, and nothing else", () => {
      for (const readiness of [NO_VENUE_READINESS, SETUP_READINESS, OPERATIONAL_READINESS]) {
        const sections = buildNavSections(readiness, true);
        const ended = sections.filter((s) => s.placement === "end").map((s) => s.label);
        expect(ended).toEqual(["Account", "Admin"]);
      }
    });

    it("localizes the new group labels", async () => {
      localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
      await localeRuntime.i18n.changeLanguage("es-MX");
      try {
        const labels = buildNavSections(OPERATIONAL_READINESS, false).map((s) => s.label);
        expect(labels).toContain(esMX.nav.sections.tonight);
        expect(labels).toContain(esMX.nav.sections.guestsInsights);
        expect(esMX.nav.sections.tonight).not.toBe("Tonight");
      } finally {
        await localeRuntime.i18n.changeLanguage("en-US");
      }
    });
  });

  describe("admin gating (#3069)", () => {
    it("includes the Admin section only for admins in operational mode", () => {
      const asAdmin = buildNavSections(OPERATIONAL_READINESS, true);
      expect(asAdmin.find((s) => s.label === "Admin")).toBeDefined();

      const asNonAdmin = buildNavSections(OPERATIONAL_READINESS, false);
      expect(asNonAdmin.find((s) => s.label === "Admin")).toBeUndefined();
    });

    it("includes the Admin section only for admins in setup mode", () => {
      const asAdmin = buildNavSections(SETUP_READINESS, true);
      expect(asAdmin.find((s) => s.label === "Admin")).toBeDefined();

      const asNonAdmin = buildNavSections(SETUP_READINESS, false);
      expect(asNonAdmin.find((s) => s.label === "Admin")).toBeUndefined();
    });
  });

  describe("Events entry (#11811)", () => {
    const eventsItem = (options?: Parameters<typeof buildNavSections>[3]) =>
      buildNavSections(OPERATIONAL_READINESS, false, undefined, options)
        .flatMap((s) => s.items)
        .find((i) => i.id === "events");

    it("is absent unless the caller may see event requests", () => {
      expect(eventsItem()).toBeUndefined();
    });

    it("links to /events with the unread count as its badge", () => {
      expect(eventsItem({ events: { newCount: 3 } })).toMatchObject({
        label: "Events",
        action: { type: "route", path: "/events" },
        badge: "3 new",
      });
    });

    it("carries no badge when nothing is new", () => {
      expect(eventsItem({ events: { newCount: 0 } })?.badge).toBeUndefined();
    });
  });
});

describe("sectionLabelForSegment", () => {
  const operational = buildNavSections(OPERATIONAL_READINESS, true);

  it.each([
    ["timeline", "Tonight"],
    ["reservations", "Tonight"],
    ["guests", "Guests & insights"],
    ["activity", "Guests & insights"],
    ["availability", "Manage"],
    ["settings", "Account"],
    ["admin", "Admin"],
  ])("names the section that owns /%s", (segment, label) => {
    expect(sectionLabelForSegment(operational, segment)).toBe(label);
  });

  it("names no section for Home or a route the sidebar does not list", () => {
    expect(sectionLabelForSegment(operational, "dashboard")).toBeUndefined();
    expect(sectionLabelForSegment(operational, "chat")).toBeUndefined();
    expect(sectionLabelForSegment(operational, "nope")).toBeUndefined();
  });

  it("puts Availability under Get Started while the venue is still in setup", () => {
    expect(sectionLabelForSegment(buildNavSections(SETUP_READINESS, false), "availability")).toBe(
      "Get Started"
    );
  });
});

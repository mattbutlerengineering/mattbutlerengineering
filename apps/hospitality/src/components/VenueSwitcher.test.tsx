import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentPropsWithRef } from "react";
import { VenueSwitcher } from "./VenueSwitcher.js";
import type { Venue } from "@mbe/types";

/* ── Mock rialto Button (hospitality rule: rialto components only, #11946) ── */

vi.mock("@mattbutlerengineering/rialto", () => ({
  Button: ({ children, ...props }: ComponentPropsWithRef<"button">) => (
    <button data-testid="rialto-button" {...props}>
      {children}
    </button>
  ),
}));

/* ── Mock VenueContext ──────────────────────────────────────── */

const mockSetVenueId = vi.fn();

let mockContextValue = {
  venues: [] as readonly Venue[],
  selectedVenueId: null as string | null,
  selectedVenue: null as Venue | null,
  setVenueId: mockSetVenueId,
  isLoading: false,
  isMultiVenue: false,
};

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => mockContextValue,
}));

/* ── Mock CSS modules ───────────────────────────────────────── */

vi.mock("./VenueSwitcher.module.css", () => ({
  default: {
    root: "root",
    trigger: "trigger",
    triggerInteractive: "triggerInteractive",
    chevron: "chevron",
    chevronOpen: "chevronOpen",
    venueName: "venueName",
    dropdown: "dropdown",
    option: "option",
    optionSelected: "optionSelected",
    checkmark: "checkmark",
    divider: "divider",
    addVenue: "addVenue",
  },
}));

/* ── Fixtures ───────────────────────────────────────────────── */

const VENUE_A: Venue = {
  id: "venue-a",
  venueGroupId: null,
  name: "Venue Alpha",
  slug: "venue-alpha",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

const VENUE_B: Venue = {
  id: "venue-b",
  venueGroupId: null,
  name: "Venue Beta",
  slug: "venue-beta",
  ianaTimezone: "America/Chicago",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

/* ── Tests ──────────────────────────────────────────────────── */

describe("VenueSwitcher", () => {
  const onNavigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("single venue", () => {
    beforeEach(() => {
      mockContextValue = {
        venues: [VENUE_A],
        selectedVenueId: VENUE_A.id,
        selectedVenue: VENUE_A,
        setVenueId: mockSetVenueId,
        isLoading: false,
        isMultiVenue: false,
      };
    });

    it("shows the venue name", () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      expect(screen.getByText("Venue Alpha")).toBeDefined();
    });

    // #9873: with one venue the dropdown still opens, so "Add Venue" stays reachable.
    it("opens a listbox with the venue and Add Venue on click", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      const trigger = screen.getByRole("button", { name: /Current venue/ });
      expect(trigger.getAttribute("aria-haspopup")).toBe("listbox");
      await userEvent.click(trigger);
      expect(screen.getByRole("listbox")).toBeDefined();
      expect(screen.getByRole("option", { name: /Venue Alpha/ })).toBeDefined();
    });

    it("calls onNavigate with /onboarding when Add Venue is clicked", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      await userEvent.click(screen.getByText("Add Venue"));
      expect(onNavigate).toHaveBeenCalledWith("/onboarding");
    });
  });

  describe("multi venue", () => {
    beforeEach(() => {
      mockContextValue = {
        venues: [VENUE_A, VENUE_B],
        selectedVenueId: VENUE_A.id,
        selectedVenue: VENUE_A,
        setVenueId: mockSetVenueId,
        isLoading: false,
        isMultiVenue: true,
      };
    });

    it("opens dropdown on trigger click", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      const trigger = screen.getByRole("button", { name: /Current venue/ });
      await userEvent.click(trigger);
      expect(screen.getByRole("listbox")).toBeDefined();
    });

    it("lists all venues in the dropdown", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      // Venue Alpha appears in both trigger and dropdown option
      expect(screen.getAllByText("Venue Alpha").length).toBeGreaterThan(0);
      expect(screen.getByText("Venue Beta")).toBeDefined();
    });

    it("renders the trigger, options and Add Venue through the rialto Button component (#11946)", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      const trigger = screen.getByRole("button", { name: /Current venue/ });
      expect(trigger.getAttribute("data-testid")).toBe("rialto-button");
      await userEvent.click(trigger);
      const options = screen.getAllByRole("option");
      options.forEach((option) => expect(option.getAttribute("data-testid")).toBe("rialto-button"));
      const addVenue = screen.getByText("Add Venue").closest("button");
      expect(addVenue?.getAttribute("data-testid")).toBe("rialto-button");
    });

    it("calls setVenueId when selecting a venue", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      // Click Venue Beta option
      const options = screen.getAllByRole("option");
      const venueBOption = options.find((o) => o.textContent?.includes("Venue Beta"));
      expect(venueBOption).toBeDefined();
      await userEvent.click(venueBOption!);
      expect(mockSetVenueId).toHaveBeenCalledWith(VENUE_B.id);
    });

    it("closes dropdown after selecting a venue", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      const options = screen.getAllByRole("option");
      await userEvent.click(options[0]!);
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("calls onNavigate with /onboarding when '+ Add Venue' is clicked", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      const addButton = screen.getByText("Add Venue");
      await userEvent.click(addButton);
      expect(onNavigate).toHaveBeenCalledWith("/onboarding");
    });

    it("closes dropdown after clicking '+ Add Venue'", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      await userEvent.click(screen.getByText("Add Venue"));
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("closes dropdown on Escape key", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      expect(screen.getByRole("listbox")).toBeDefined();
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("returns keyboard focus to the trigger button on Escape (#5158)", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      const trigger = screen.getByRole("button", { name: /Current venue/ });
      await userEvent.click(trigger);
      await userEvent.keyboard("{Escape}");
      expect(document.activeElement).toBe(trigger);
    });

    it("returns keyboard focus to the trigger button on outside click (#5158)", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      const trigger = screen.getByRole("button", { name: /Current venue/ });
      await userEvent.click(trigger);
      expect(screen.getByRole("listbox")).toBeDefined();
      fireEvent.mouseDown(document.body);
      expect(document.activeElement).toBe(trigger);
    });

    it("returns keyboard focus to the trigger button after selecting a venue (#5158)", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      const trigger = screen.getByRole("button", { name: /Current venue/ });
      await userEvent.click(trigger);
      const options = screen.getAllByRole("option");
      const venueBOption = options.find((o) => o.textContent?.includes("Venue Beta"));
      await userEvent.click(venueBOption!);
      expect(document.activeElement).toBe(trigger);
    });

    it("focuses the currently selected venue option when the dropdown opens", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      const options = screen.getAllByRole("option");
      const selectedOption = options.find((o) => o.textContent?.includes("Venue Alpha"));
      expect(document.activeElement).toBe(selectedOption);
    });

    it("only the active option is a Tab stop (roving tabindex)", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      const options = screen.getAllByRole("option");
      const active = options.find((o) => o === document.activeElement);
      expect(active?.getAttribute("tabindex")).toBe("0");
      options
        .filter((o) => o !== active)
        .forEach((o) => expect(o.getAttribute("tabindex")).toBe("-1"));
    });

    it("moves focus to the next option on ArrowDown", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      await userEvent.keyboard("{ArrowDown}");
      const options = screen.getAllByRole("option");
      const venueBOption = options.find((o) => o.textContent?.includes("Venue Beta"));
      expect(document.activeElement).toBe(venueBOption);
    });

    it("moves focus to the previous option on ArrowUp, wrapping to the last option", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      await userEvent.keyboard("{ArrowUp}");
      const options = screen.getAllByRole("option");
      const venueBOption = options.find((o) => o.textContent?.includes("Venue Beta"));
      expect(document.activeElement).toBe(venueBOption);
    });

    it("jumps to the last option on End and back to the first on Home", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      await userEvent.keyboard("{End}");
      const venueBOption = screen
        .getAllByRole("option")
        .find((o) => o.textContent?.includes("Venue Beta"));
      expect(document.activeElement).toBe(venueBOption);

      await userEvent.keyboard("{Home}");
      const venueAOption = screen
        .getAllByRole("option")
        .find((o) => o.textContent?.includes("Venue Alpha"));
      expect(document.activeElement).toBe(venueAOption);
    });

    it("selects the focused venue on Enter", async () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      await userEvent.click(screen.getByRole("button", { name: /Current venue/ }));
      await userEvent.keyboard("{ArrowDown}{Enter}");
      expect(mockSetVenueId).toHaveBeenCalledWith(VENUE_B.id);
    });
  });

  describe("no selected venue", () => {
    beforeEach(() => {
      mockContextValue = {
        venues: [],
        selectedVenueId: null,
        selectedVenue: null,
        setVenueId: mockSetVenueId,
        isLoading: false,
        isMultiVenue: false,
      };
    });

    it("renders nothing when there is no selected venue", () => {
      const { container } = render(<VenueSwitcher onNavigate={onNavigate} />);
      expect(container.firstChild).toBeNull();
    });
  });

  describe("scoped visibility (#3069)", () => {
    beforeEach(() => {
      // Context is already scoped by the backend to the operator's memberships;
      // the switcher must render exactly that set and never a venue outside it.
      mockContextValue = {
        venues: [VENUE_A],
        selectedVenueId: VENUE_A.id,
        selectedVenue: VENUE_A,
        setVenueId: mockSetVenueId,
        isLoading: false,
        isMultiVenue: false,
      };
    });

    it("renders only venues present in the scoped context", () => {
      render(<VenueSwitcher onNavigate={onNavigate} />);
      expect(screen.getByText("Venue Alpha")).toBeDefined();
      // A venue the operator is not a member of must never surface.
      expect(screen.queryByText("Venue Beta")).toBeNull();
    });
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { BrowserRouter } from "react-router";
import { DashboardSidebar } from "./DashboardSidebar.js";
import { buildNavSections, type NavItem, type NavSection } from "../nav-sections.js";
import { CONCEPT_IDS } from "../resource-identity/registry.js";
import { SubnavSlotContext } from "./availability/rail/subnav-slot.js";

describe("DashboardSidebar", () => {
  const mockSections: NavSection[] = [
    {
      label: "Main",
      items: [
        { id: "dashboard", label: "Dashboard", action: { type: "route", path: "/dashboard" } },
        { id: "timeline", label: "Timeline", action: { type: "route", path: "/timeline" } },
      ],
    },
    {
      label: "Get Started",
      items: [
        {
          id: "availability",
          label: "Availability",
          action: { type: "route", path: "/availability" },
          badge: "1 of 3",
        },
      ],
    },
  ];

  beforeEach(() => {
    localStorage.clear();
  });

  const renderSidebar = (props = {}) => {
    return render(
      <BrowserRouter>
        <DashboardSidebar
          sections={mockSections}
          activePath="/dashboard"
          onAction={vi.fn()}
          isMobileOpen={false}
          onMobileClose={vi.fn()}
          {...props}
        />
      </BrowserRouter>
    );
  };

  describe("resource identity", () => {
    const identitySections: NavSection[] = [
      {
        items: [
          {
            id: "reservations",
            label: "Reservations",
            action: { type: "route", path: "/reservations" },
            resource: "reservation",
          },
          { id: "home", label: "Dashboard", action: { type: "route", path: "/dashboard" } },
        ],
      },
    ];

    it("draws a chip beside a resource item and keeps its label text", () => {
      renderSidebar({ sections: identitySections });
      const button = screen.getByRole("button", { name: "Reservations" });
      expect(button.textContent).toBe("Reservations");
      expect(button.querySelector('[data-resource="reservation"][data-identity]')).not.toBeNull();
    });

    it("draws a concept sticker in the neutral slot, never a utility icon, for a concept item (ADR-071)", () => {
      renderSidebar({ sections: identitySections });
      const button = screen.getByRole("button", { name: "Dashboard" });
      expect(button.textContent).toBe("Dashboard");
      expect(
        button.querySelector('svg[data-resource="dashboard"][data-identity="none"]')
      ).not.toBeNull();
      expect(button.querySelector("svg[data-utility-icon]")).toBeNull();
    });

    it("draws the sticker, never a utility icon, for every concept nav item (#12558)", () => {
      const readiness = (status: "operational" | "setup") => ({
        status,
        completedSteps: ["onboarding" as const],
        nextStep: null,
        progress: 100,
      });
      const built: readonly NavItem[] = [readiness("operational"), readiness("setup")]
        .flatMap((venue) => buildNavSections(venue, true, undefined, { events: { newCount: 1 } }))
        .flatMap((section) => section.items)
        .concat({ id: "chat", label: "Chat", action: { type: "chat" } });
      const items = [...new Map(built.map((item) => [item.id, item])).values()].filter(
        (item) => !item.resource
      );
      renderSidebar({ sections: [{ items }] });

      const buttons = screen.getAllByRole("button");
      expect(buttons).toHaveLength(items.length);
      const drawn = buttons.map((button) => {
        expect(button.querySelector("svg[data-utility-icon]"), button.textContent).toBeNull();
        return button.querySelector("svg[data-resource]")?.getAttribute("data-resource");
      });
      expect([...drawn].sort()).toEqual([...CONCEPT_IDS].sort());
    });

    it("draws a line glyph, not a sticker, for a control item (ADR-072)", () => {
      renderSidebar({
        sections: [
          {
            items: [{ id: "signout", label: "Sign Out", action: { type: "signout" } }],
          },
        ],
      });
      const button = screen.getByRole("button", { name: "Sign Out" });
      expect(button.querySelector('svg[data-utility-icon="signout"]')).not.toBeNull();
      expect(button.querySelector("svg[data-resource]")).toBeNull();
    });

    it("draws the section chevrons as control glyphs of one style", () => {
      renderSidebar();
      const chevrons = document.querySelectorAll('svg[data-utility-icon="chevron"]');
      expect(chevrons.length).toBeGreaterThan(0);
      for (const chevron of chevrons) {
        expect(chevron.getAttribute("stroke-width")).toBe("1.5");
        expect(chevron.getAttribute("width")).toBe("12");
      }
    });
  });

  it("renders footerSlot after the nav sections", () => {
    renderSidebar({ footerSlot: <div data-testid="footer-slot">footer</div> });
    const footer = screen.getByTestId("footer-slot");
    const lastNavItem = screen.getByText("Timeline");
    expect(
      lastNavItem.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  describe("the Availability drill-in panel (#9944, #10645)", () => {
    const withAvailability: NavSection[] = [
      {
        label: "Manage",
        items: [
          {
            id: "availability",
            label: "Availability",
            action: { type: "route", path: "/availability" },
          },
          { id: "menus", label: "Menus", action: { type: "route", path: "/menus" } },
        ],
      },
    ];

    const tree = (
      sections: NavSection[],
      activePath: string,
      setSlot: () => void,
      withSlot = true,
      onAction: () => void = vi.fn()
    ) => {
      const sidebar = (
        <DashboardSidebar
          sections={sections}
          activePath={activePath}
          onAction={onAction}
          isMobileOpen={false}
          onMobileClose={vi.fn()}
        />
      );
      return (
        <BrowserRouter>
          {withSlot ? (
            <SubnavSlotContext.Provider value={{ slot: null, setSlot, onPick: vi.fn() }}>
              {sidebar}
            </SubnavSlotContext.Provider>
          ) : (
            sidebar
          )}
        </BrowserRouter>
      );
    };

    const renderAt = (sections: NavSection[], activePath: string, withSlot = true) => {
      const setSlot = vi.fn();
      const onAction = vi.fn();
      const view = render(tree(sections, activePath, setSlot, withSlot, onAction));
      const goTo = (path: string) =>
        view.rerender(tree(sections, path, setSlot, withSlot, onAction));
      const slotElement = () =>
        (setSlot.mock.calls.at(-1)?.[0] as HTMLElement | null | undefined) ?? null;
      return { setSlot, goTo, slotElement, onAction };
    };

    const backButton = () => screen.queryByRole("button", { name: "Main menu" });

    it("on an Availability page shows only the Availability panel, with the slot inside it", () => {
      const { slotElement } = renderAt(withAvailability, "/availability");
      expect(backButton()).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Availability" })).toBeInTheDocument();
      expect(screen.queryByText("Manage")).not.toBeInTheDocument();
      expect(screen.queryByText("Menus")).not.toBeInTheDocument();
      // The slot is the panel's own element, not a row nested under a nav item.
      expect(slotElement()?.closest("li")).toBeNull();
    });

    it("titles the panel with the Availability chip beside the heading text", () => {
      const sections: NavSection[] = [
        {
          label: "Manage",
          items: [
            {
              id: "availability",
              label: "Availability",
              resource: "availability",
              action: { type: "route", path: "/availability" },
            },
          ],
        },
      ];
      renderAt(sections, "/availability");
      const heading = screen.getByRole("heading", { name: "Availability" });
      const chip = heading.querySelector('[data-resource="availability"][data-identity]');
      expect(chip).not.toBeNull();
      expect(heading.textContent).toBe("Availability");
    });

    it("drills in on the pre-launch Availability item, the one with the launch badge", () => {
      renderAt(mockSections, "/availability");
      expect(backButton()).toBeInTheDocument();
      expect(screen.queryByText("Dashboard")).not.toBeInTheDocument();
    });

    it("Main menu shows the full nav, with Availability still marked as holding the page", () => {
      const { slotElement } = renderAt(withAvailability, "/availability");
      fireEvent.click(backButton()!);
      expect(screen.getByText("Menus")).toBeInTheDocument();
      expect(backButton()).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Availability" })).toHaveAttribute(
        "aria-current",
        "true"
      );
      expect(slotElement()).toBeNull();
    });

    it("Main menu moves focus to the Availability item, and that item moves it back to Main menu", () => {
      renderAt(withAvailability, "/availability");
      fireEvent.click(backButton()!);
      const host = screen.getByRole("button", { name: "Availability" });
      expect(host).toHaveFocus();
      fireEvent.click(host);
      expect(backButton()).toHaveFocus();
    });

    it("clicking Availability in the full nav drills back in", () => {
      renderAt(withAvailability, "/availability");
      fireEvent.click(backButton()!);
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      expect(backButton()).toBeInTheDocument();
    });

    it("going back into the panel from a deep page stays on that page", () => {
      const { onAction } = renderAt(withAvailability, "/availability/floor-plans/abc");
      fireEvent.click(backButton()!);
      fireEvent.click(screen.getByRole("button", { name: "Availability" }));
      expect(backButton()).toBeInTheDocument();
      // A route change would tear down the page, and any unsaved edit with it.
      expect(onAction).not.toHaveBeenCalled();
    });

    it("keeps the launch progress count in the panel title", () => {
      renderAt(mockSections, "/availability");
      expect(screen.getByRole("heading", { name: "Availability 1 of 3" })).toBeInTheDocument();
    });

    it("moving to another Availability page drills back in", () => {
      const { goTo } = renderAt(withAvailability, "/availability");
      fireEvent.click(backButton()!);
      goTo("/availability/calendar");
      expect(backButton()).toBeInTheDocument();
    });

    it("leaving Availability and returning drills in, whatever was chosen before", () => {
      const { goTo } = renderAt(withAvailability, "/availability");
      fireEvent.click(backButton()!);
      goTo("/menus");
      expect(backButton()).not.toBeInTheDocument();
      goTo("/availability");
      expect(backButton()).toBeInTheDocument();
    });

    it("off Availability shows the full nav and no slot", () => {
      const { setSlot } = renderAt(withAvailability, "/menus");
      expect(backButton()).not.toBeInTheDocument();
      expect(screen.getByText("Manage")).toBeInTheDocument();
      expect(setSlot.mock.calls.some(([el]) => el)).toBe(false);
    });

    it("never drills in without a slot provider", () => {
      renderAt(withAvailability, "/availability", false);
      expect(backButton()).not.toBeInTheDocument();
      expect(screen.getByText("Menus")).toBeInTheDocument();
    });

    it("no longer hosts it under the retired map's item id", () => {
      const { setSlot } = renderAt(
        [
          {
            label: "Get Started",
            items: [
              { id: "setup", label: "Setup", action: { type: "route", path: "/availability" } },
            ],
          },
        ],
        "/availability"
      );
      expect(backButton()).not.toBeInTheDocument();
      expect(setSlot.mock.calls.some(([el]) => el)).toBe(false);
    });
  });

  describe("group behaviour", () => {
    const groups: NavSection[] = [
      {
        id: "Tonight",
        label: "Tonight",
        items: [
          { id: "timeline", label: "Timeline", action: { type: "route", path: "/timeline" } },
        ],
      },
      {
        id: "Manage",
        label: "Manage",
        items: [{ id: "menus", label: "Menus", action: { type: "route", path: "/menus" } }],
      },
      {
        id: "Account",
        label: "Account",
        placement: "end",
        items: [{ id: "profile", label: "Profile", action: { type: "route", path: "/profile" } }],
      },
    ];
    const renderGroups = (activePath: string) =>
      render(
        <BrowserRouter>
          <DashboardSidebar sections={groups} activePath={activePath} onAction={vi.fn()} />
        </BrowserRouter>
      );
    const header = (name: string) => screen.getByRole("button", { name });

    it("opens the group holding the active page even when it was saved collapsed", () => {
      localStorage.setItem("hospitality-sidebar-collapsed", JSON.stringify(["Manage", "Tonight"]));
      renderGroups("/menus");
      expect(header("Manage")).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("button", { name: "Menus" })).toBeInTheDocument();
      expect(header("Tonight")).toHaveAttribute("aria-expanded", "false");
    });

    it("re-opens a collapsed group when navigation lands in it", () => {
      const view = renderGroups("/timeline");
      fireEvent.click(header("Manage"));
      expect(header("Manage")).toHaveAttribute("aria-expanded", "false");
      view.rerender(
        <BrowserRouter>
          <DashboardSidebar sections={groups} activePath="/menus" onAction={vi.fn()} />
        </BrowserRouter>
      );
      expect(header("Manage")).toHaveAttribute("aria-expanded", "true");
    });

    it("lets the user collapse the active group again on the same page", () => {
      renderGroups("/menus");
      fireEvent.click(header("Manage"));
      expect(header("Manage")).toHaveAttribute("aria-expanded", "false");
    });

    it("points each header's aria-controls at its list", () => {
      renderGroups("/timeline");
      const id = header("Tonight").getAttribute("aria-controls");
      expect(id).toBeTruthy();
      const list = document.getElementById(id!);
      expect(list?.tagName).toBe("UL");
      expect(list).toContainElement(screen.getByRole("button", { name: "Timeline" }));
    });

    it("renders end-placed groups after the others and marks them", () => {
      renderGroups("/timeline");
      const labels = screen.getAllByRole("button", { expanded: true }).map((b) => b.textContent);
      expect(labels.indexOf("Account")).toBeGreaterThan(labels.indexOf("Manage"));
      expect(header("Account").closest("[data-placement]")).toHaveAttribute(
        "data-placement",
        "end"
      );
      expect(header("Manage").closest("[data-placement]")).toBeNull();
    });
  });

  it("renders navigation labels", () => {
    renderSidebar();
    expect(screen.getByText("Dashboard")).toBeDefined();
    expect(screen.getByText("Timeline")).toBeDefined();
  });

  it("renders section labels", () => {
    renderSidebar();
    expect(screen.getByText("Main")).toBeDefined();
    expect(screen.getByText("Get Started")).toBeDefined();
  });

  it("toggles section collapse", () => {
    renderSidebar();
    const mainButton = screen.getByText("Main").closest("button");
    expect(mainButton).toBeDefined();

    // Toggle collapse
    if (mainButton) fireEvent.click(mainButton);

    expect(mainButton?.getAttribute("aria-expanded")).toBe("false");
  });

  it("renders the progress count inside the item's accessible name", () => {
    renderSidebar();
    const item = screen.getByRole("button", { name: "Availability 1 of 3" });
    expect(item.textContent).toContain("1 of 3");
  });

  it("renders an item without a badge as its label alone", () => {
    renderSidebar();
    expect(screen.getByRole("button", { name: "Timeline" })).toBeDefined();
  });

  it("marks only the most specific item current when one path holds another", () => {
    const sections: NavSection[] = [
      {
        label: "Manage",
        items: [
          {
            id: "availability",
            label: "Availability",
            action: { type: "route", path: "/availability" },
          },
          {
            id: "setup",
            label: "Availability map",
            action: { type: "route", path: "/availability/map" },
          },
        ],
      },
    ];
    renderSidebar({ sections, activePath: "/availability/map" });
    expect(screen.getByRole("button", { name: "Availability map" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("button", { name: "Availability" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("keeps a parent item current on its other children", () => {
    const sections: NavSection[] = [
      {
        label: "Manage",
        items: [
          {
            id: "availability",
            label: "Availability",
            action: { type: "route", path: "/availability" },
          },
          {
            id: "setup",
            label: "Availability map",
            action: { type: "route", path: "/availability/map" },
          },
        ],
      },
    ];
    renderSidebar({ sections, activePath: "/availability/hours" });
    expect(screen.getByRole("button", { name: "Availability" })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });

  it("moves focus into the open mobile drawer, traps Tab, and restores focus to the trigger on close", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const { rerender, container } = renderSidebar({ isMobileOpen: false });
    const ui = (open: boolean) => (
      <BrowserRouter>
        <DashboardSidebar
          sections={mockSections}
          activePath="/dashboard"
          onAction={vi.fn()}
          isMobileOpen={open}
          onMobileClose={vi.fn()}
        />
      </BrowserRouter>
    );
    rerender(ui(true));
    const nav = container.querySelector("nav") as HTMLElement;
    expect(nav.contains(document.activeElement)).toBe(true);

    const focusable = Array.from(nav.querySelectorAll<HTMLElement>("button"));
    const last = focusable[focusable.length - 1] as HTMLElement;
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(focusable[0]);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    rerender(ui(false));
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  // What an item opens (the chat drawer) remembers the focused element to return to, so it
  // must be the drawer's opener, not the item that is about to be hidden (#11441).
  it("hands focus back to the mobile drawer's opener before running an item", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    let focusedAtAction: Element | null = null;
    const ui = (open: boolean) => (
      <BrowserRouter>
        <DashboardSidebar
          sections={mockSections}
          activePath="/dashboard"
          onAction={() => {
            focusedAtAction = document.activeElement;
          }}
          isMobileOpen={open}
          onMobileClose={vi.fn()}
        />
      </BrowserRouter>
    );
    const { rerender } = render(ui(false));
    rerender(ui(true));
    const item = screen.getByRole("button", { name: /Availability/ });
    item.focus();
    fireEvent.click(item);
    expect(focusedAtAction).toBe(trigger);
    trigger.remove();
  });

  describe("chat agent presence (#13633)", () => {
    const chatSections: NavSection[] = [
      {
        id: "Tools",
        label: "Tools",
        items: [{ id: "chat", label: "Chat", action: { type: "chat" } }],
      },
    ];

    it("shows a pulsing StatusLED when the agent is working in the background", () => {
      renderSidebar({
        sections: chatSections,
        chatAgentState: { status: "working", pendingCount: 0, hasUnread: false },
      });
      const presence = screen.getByTestId("chat-nav-presence");
      expect(presence.querySelector('[role="img"][aria-label="Agent is working"]')).not.toBeNull();
      expect(screen.queryByTestId("chat-pending-badge")).toBeNull();
    });

    it("shows a compact count badge when approvals are waiting", () => {
      renderSidebar({
        sections: chatSections,
        chatAgentState: { status: "awaitingApproval", pendingCount: 3, hasUnread: true },
      });
      const badge = screen.getByTestId("chat-pending-badge");
      expect(badge).toHaveTextContent("3");
      expect(badge).toHaveAttribute("aria-label", "3 pending approvals");
    });

    it("renders nothing extra when idle with no pending approvals or unread replies", () => {
      renderSidebar({
        sections: chatSections,
        chatAgentState: { status: "idle", pendingCount: 0, hasUnread: false },
      });
      expect(screen.queryByTestId("chat-nav-presence")).toBeNull();
    });
  });
});

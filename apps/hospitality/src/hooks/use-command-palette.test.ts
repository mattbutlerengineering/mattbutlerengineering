import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCommandPalette } from "./use-command-palette.js";
import type { NavSection } from "../nav-sections.js";
import { ResourceChip } from "../resource-identity/ResourceChip.js";
import { UtilityIcon } from "../resource-identity/UtilityIcon.js";
import { localeRuntime } from "../i18n/runtime.js";
import esMX from "../i18n/catalogs/es-MX.json";
import type { ReactElement } from "react";

vi.mock("@mattbutlerengineering/rialto", () => ({
  useThemeState: vi.fn(() => ({ preference: "system", setTheme: vi.fn(), resolved: "light" })),
  resolveTheme: vi.fn((t: string) => t),
}));

describe("useCommandPalette", () => {
  const mockSections: NavSection[] = [
    {
      label: "Main",
      items: [
        { id: "dashboard", label: "Dashboard", action: { type: "route", path: "/dashboard" } },
        { id: "timeline", label: "Timeline", action: { type: "route", path: "/timeline" } },
      ],
    },
    {
      label: "Settings",
      items: [{ id: "profile", label: "Profile", action: { type: "route", path: "/profile" } }],
    },
  ];

  const mockRunAction = vi.fn();
  const mockToggleTheme = vi.fn();

  const defaultOptions = {
    sections: mockSections,
    runAction: mockRunAction,
    toggleTheme: mockToggleTheme,
    isManager: true,
  };

  it("offers a manager New floor plan with its form open, and a host not at all (#14935)", () => {
    const picked = (isManager: boolean) => {
      const { result } = renderHook(() => useCommandPalette({ ...defaultOptions, isManager }));
      mockRunAction.mockClear();
      result.current.items.find((item) => item.id === "action-new-floor-plan")?.onSelect?.();
      return mockRunAction.mock.calls;
    };

    expect(picked(true)).toEqual([[{ type: "route", path: "/availability/floor-plans?new=true" }]]);
    expect(picked(false)).toEqual([]);
  });

  it("returns open as false initially", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));
    expect(result.current.open).toBe(false);
  });

  it("closes when the viewport changes form, since the page beneath may mount a focus-taking surface (#8029)", () => {
    const listeners: (() => void)[] = [];
    let tablet = false;
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: tablet && query === "(max-width: 1024px)",
      addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    const { result } = renderHook(() => useCommandPalette(defaultOptions));
    act(() => result.current.setOpen(true));
    expect(result.current.open).toBe(true);

    tablet = true;
    act(() => listeners.forEach((listener) => listener()));

    expect(result.current.open).toBe(false);
    window.matchMedia = original;
  });

  it("setOpen toggles the open state", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));

    act(() => {
      result.current.setOpen(true);
    });
    expect(result.current.open).toBe(true);

    act(() => {
      result.current.setOpen(false);
    });
    expect(result.current.open).toBe(false);
  });

  it("builds navigation items from sections", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));

    const navItems = result.current.items.filter((item) => item.group !== "Actions");
    expect(navItems).toHaveLength(3);
    expect(navItems[0]).toMatchObject({ id: "dashboard", label: "Dashboard", group: "Main" });
    expect(navItems[1]).toMatchObject({ id: "timeline", label: "Timeline", group: "Main" });
    expect(navItems[2]).toMatchObject({ id: "profile", label: "Profile", group: "Settings" });
  });

  it("builds action items with correct labels", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));

    const actionItems = result.current.items.filter((item) => item.group === "Actions");
    expect(actionItems).toHaveLength(4);

    const labels = actionItems.map((item) => item.label);
    expect(labels).toContain("New Reservation");
    expect(labels).toContain("Walk-in guest");
    expect(labels).toContain("New Floor Plan");
    expect(labels).toContain("Toggle Theme");
    expect(labels).not.toContain("Sign Out");
  });

  it("navigating via item calls navigate", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));

    const dashboardItem = result.current.items.find((item) => item.id === "dashboard");
    dashboardItem?.onSelect!();

    expect(mockRunAction).toHaveBeenCalledWith({ type: "route", path: "/dashboard" });
  });

  it("toggle theme action calls toggleTheme", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));

    const themeItem = result.current.items.find((item) => item.id === "action-toggle-theme");
    themeItem?.onSelect!();

    expect(mockToggleTheme).toHaveBeenCalled();
  });

  it("the chat panel item runs the chat action and never routes to a sentinel path", () => {
    const sections: NavSection[] = [
      { items: [{ id: "chat-panel", label: "Chat panel", action: { type: "chat" } }] },
    ];
    const { result } = renderHook(() => useCommandPalette({ ...defaultOptions, sections }));

    result.current.items.find((item) => item.id === "chat-panel")?.onSelect!();

    expect(mockRunAction).toHaveBeenCalledWith({ type: "chat" });
    expect(mockRunAction).not.toHaveBeenCalledWith({ type: "route", path: "/__chat__" });
  });

  it("a signout nav item runs the signout action", () => {
    const sections: NavSection[] = [
      {
        label: "Account",
        items: [{ id: "signout", label: "Sign Out", action: { type: "signout" } }],
      },
    ];
    const { result } = renderHook(() => useCommandPalette({ ...defaultOptions, sections }));

    result.current.items.find((item) => item.id === "signout")?.onSelect!();

    expect(mockRunAction).toHaveBeenCalledWith({ type: "signout" });
  });

  it("builds groups with Actions first, then the nav sections in order", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));

    expect(result.current.groups[0]).toBe("Actions");
    expect(result.current.groups).toEqual(["Actions", "Main", "Settings"]);
  });

  it("deduplicates section group names", () => {
    const sectionsWithDupes: NavSection[] = [
      { label: "Main", items: [{ id: "a", label: "A", action: { type: "route", path: "/a" } }] },
      { label: "Main", items: [{ id: "b", label: "B", action: { type: "route", path: "/b" } }] },
    ];

    const { result } = renderHook(() =>
      useCommandPalette({ ...defaultOptions, sections: sectionsWithDupes })
    );

    expect(result.current.groups).toEqual(["Actions", "Main"]);
  });

  it("uses 'Navigation' as group name for sections without label", () => {
    const sectionsNoLabel: NavSection[] = [
      { items: [{ id: "home", label: "Home", action: { type: "route", path: "/" } }] },
    ];

    const { result } = renderHook(() =>
      useCommandPalette({ ...defaultOptions, sections: sectionsNoLabel })
    );

    const homeItem = result.current.items.find((item) => item.id === "home");
    expect(homeItem?.group).toBe("Navigation");
    expect(result.current.groups).toContain("Navigation");
  });

  it("walk-in action navigates with query param", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));

    const walkinItem = result.current.items.find((item) => item.id === "action-walkin");
    walkinItem?.onSelect!();

    expect(mockRunAction).toHaveBeenCalledWith({ type: "route", path: "/timeline?walkin=true" });
  });

  it("new reservation action navigates to the Reservations page carrying the new=true intent (architecture § Amendment 2026-09-04)", () => {
    const { result } = renderHook(() => useCommandPalette(defaultOptions));

    const item = result.current.items.find((i) => i.id === "action-new-reservation");
    expect(item?.label).toBe("New Reservation");
    item?.onSelect!();

    expect(mockRunAction).toHaveBeenCalledWith({ type: "route", path: "/reservations?new=true" });
  });

  describe("resource identity in the icon slot", () => {
    const sections: NavSection[] = [
      {
        label: "Manage",
        items: [
          {
            id: "floor-plans",
            label: "Floor Plans",
            resource: "floorPlan",
            action: { type: "route", path: "/floor-plans" },
          },
          {
            id: "sections",
            label: "Sections",
            resource: "section",
            action: { type: "route", path: "/sections" },
          },
          { id: "settings", label: "Settings", action: { type: "route", path: "/settings" } },
        ],
      },
    ];
    const itemsOf = () =>
      renderHook(() => useCommandPalette({ ...defaultOptions, sections })).result.current.items;
    const iconOf = (id: string) => {
      const item = itemsOf().find((i) => i.id === id);
      expect(item, id).toBeDefined();
      return item!.icon as ReactElement<{ resource?: string; navId?: string }>;
    };

    it("gives a Floor Plan result and a Section result different chips", () => {
      const floor = iconOf("floor-plans");
      const section = iconOf("sections");
      expect(floor.type).toBe(ResourceChip);
      expect(section.type).toBe(ResourceChip);
      expect(floor.props.resource).toBe("floorPlan");
      expect(section.props.resource).toBe("section");
    });

    it("gives a concept page its concept sticker, never a utility icon (ADR-071)", () => {
      const icon = iconOf("settings");
      expect(icon.type).toBe(ResourceChip);
      expect(icon.props.resource).toBe("settings");
    });

    it("declares the resource of each resource-creating action", () => {
      expect(iconOf("action-new-reservation").props.resource).toBe("reservation");
      expect(iconOf("action-walkin").props.resource).toBe("walkIn");
      expect(iconOf("action-new-floor-plan").props.resource).toBe("floorPlan");
    });

    it("gives the theme toggle a control glyph and leaves labels unchanged", () => {
      expect(iconOf("action-toggle-theme").type).toBe(UtilityIcon);
      const labels = itemsOf().map((i) => i.label);
      expect(labels).toEqual([
        "Floor Plans",
        "Sections",
        "Settings",
        "New Reservation",
        "Walk-in guest",
        "New Floor Plan",
        "Toggle Theme",
      ]);
    });
  });

  it("names its own actions and group headings in the dashboard's language", async () => {
    localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
    await localeRuntime.i18n.changeLanguage("es-MX");
    try {
      const { result, unmount } = renderHook(() =>
        useCommandPalette({
          ...defaultOptions,
          sections: [{ items: mockSections[0]!.items }],
        })
      );
      const actions = result.current.items.filter((item) => item.id.startsWith("action-"));
      expect(actions.map((item) => item.label)).toEqual([
        "Nueva reserva",
        "Cliente sin reservación",
        "Nuevo plano de sala",
        "Cambiar tema",
      ]);
      expect(actions.map((item) => item.group)).toEqual(Array(4).fill("Acciones"));
      expect(result.current.groups).toEqual(["Acciones", "Navegación"]);
      expect(result.current.items[0]?.group).toBe("Navegación");
      unmount();
    } finally {
      await localeRuntime.i18n.changeLanguage("en-US");
    }
  });
});

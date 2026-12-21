import { describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { useChatRequestContext, useChatScreenContext } from "./copilotContext.js";
import { localeRuntime } from "../i18n/runtime.js";
import { usePublishChatFocus } from "../hooks/useChatFocus.js";

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue: { id: "v1", ianaTimezone: "America/Los_Angeles" } }),
}));

function at(path: string) {
  function RouterAt({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>;
  }
  return RouterAt;
}

describe("useChatRequestContext", () => {
  it("sends the record the page has open even when the URL doesn't name it (#7933)", () => {
    const { result } = renderHook(
      () => {
        usePublishChatFocus({ kind: "reservation", id: "res-7" });
        return useChatRequestContext();
      },
      { wrapper: at("/timeline?date=2026-10-30") }
    );

    expect(result.current).toEqual({
      venueId: "v1",
      timeZone: "America/Los_Angeles",
      locale: "en-US",
      page: "timeline",
      focus: { kind: "reservation", id: "res-7" },
      focusDate: "2026-10-30",
    });
  });

  it("falls back to the URL's record when the page publishes none", () => {
    const { result } = renderHook(() => useChatRequestContext(), {
      wrapper: at("/menus/menu-9"),
    });

    expect(result.current).toMatchObject({ page: "menus", focus: { kind: "menu", id: "menu-9" } });
  });

  it("splits baseContext from toggleable screenContext and formats ContextChip label on /host (#12944)", () => {
    const { result } = renderHook(
      () => {
        usePublishChatFocus({ kind: "table", id: "t4", label: "Table T4" });
        return useChatScreenContext();
      },
      { wrapper: at("/host") }
    );

    expect(result.current.baseContext).toEqual({
      venueId: "v1",
      timeZone: "America/Los_Angeles",
      locale: "en-US",
    });
    expect(result.current.contextLabel).toBe("Host Stand · Table T4");
    // Wire screenContext carries only { kind, id } — never the UI-only label.
    expect(result.current.screenContext).toEqual({
      page: "host",
      focus: { kind: "table", id: "t4" },
    });
  });

  it("sends the dashboard's new locale after a mid-session switch (#10989)", async () => {
    const { result } = renderHook(() => useChatRequestContext(), { wrapper: at("/timeline") });
    expect(result.current).toMatchObject({ locale: "en-US" });

    try {
      await act(() => localeRuntime.i18n.changeLanguage("fr-CA"));
      expect(result.current).toMatchObject({ locale: "fr-CA" });
    } finally {
      await act(() => localeRuntime.i18n.changeLanguage("en-US"));
    }
  });
});

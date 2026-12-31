import { describe, it, expect, afterEach, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { localeRuntime } from "../i18n/runtime.js";
import { LanguageRegionCard } from "./LanguageRegionCard.js";

afterEach(async () => {
  await act(async () => {
    await localeRuntime.i18n.changeLanguage("en-US");
  });
  localStorage.clear();
});

describe("staff locale switcher in the Settings card", () => {
  it("switches from the Settings select without losing form input and persists the choice", async () => {
    Element.prototype.scrollIntoView = vi.fn(); // jsdom has none; the open listbox scrolls to its active option
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="note" defaultValue="" />
        <LanguageRegionCard />
      </>
    );
    await user.type(screen.getByLabelText("note"), "table by window");
    await user.click(screen.getByRole("combobox", { name: /Language/ }));
    await user.click(await screen.findByRole("option", { name: /Español/ }));
    await waitFor(() => expect(localeRuntime.i18n.language).toBe("es-MX"));
    expect(screen.getByLabelText("note")).toHaveValue("table by window");
    expect(screen.getByText("Idioma y región")).toBeInTheDocument();
    expect(Object.values(localStorage)).toContain("es-MX");
  });
});

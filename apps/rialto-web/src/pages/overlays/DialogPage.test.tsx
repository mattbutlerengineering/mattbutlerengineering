import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DialogPage } from "./DialogPage";

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {};
  // Exit animations never finish in jsdom. Reduced motion makes the listbox
  // leave immediately, which is what the combobox assertions wait on.
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

describe("DialogPage form content", () => {
  it("keeps a clicked Tire Compound inside Session Settings", async () => {
    const user = userEvent.setup();
    render(<DialogPage />);

    await user.click(screen.getByRole("button", { name: "Session Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Session Settings" });
    const compound = screen.getByRole("combobox", { name: "Tire Compound" });
    expect(compound).toHaveTextContent("Select compound...");

    await user.click(compound);
    await user.click(screen.getByRole("option", { name: "Hard (C1)" }));

    expect(compound).toHaveTextContent("Hard (C1)");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(dialog).toBeInTheDocument();

    await user.click(compound);
    await user.click(screen.getByRole("option", { name: "Medium (C3)" }));

    expect(compound).toHaveTextContent("Medium (C3)");
    expect(dialog).toBeInTheDocument();
  });

  it("keeps a Tire Compound chosen with ArrowDown and Enter", async () => {
    const user = userEvent.setup();
    render(<DialogPage />);

    await user.click(screen.getByRole("button", { name: "Session Settings" }));
    const compound = screen.getByRole("combobox", { name: "Tire Compound" });
    compound.focus();
    // First ArrowDown opens on Soft (C5); the next moves to Medium (C3).
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

    expect(compound).toHaveTextContent("Medium (C3)");
    expect(screen.getByRole("dialog", { name: "Session Settings" })).toBeInTheDocument();
  });
});

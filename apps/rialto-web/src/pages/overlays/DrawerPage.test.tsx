import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DrawerPage } from "./DrawerPage";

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

describe("DrawerPage session settings", () => {
  it("keeps a clicked Tire Compound inside the right drawer", async () => {
    const user = userEvent.setup();
    render(<DrawerPage />);

    await user.click(screen.getByRole("button", { name: "Right (default)" }));
    const drawer = screen.getByRole("dialog", { name: "Session Settings" });
    const compound = screen.getByRole("combobox", { name: "Tire Compound" });
    expect(compound).toHaveTextContent("Select compound...");

    await user.click(compound);
    await user.click(screen.getByRole("option", { name: "Hard (C1)" }));

    expect(compound).toHaveTextContent("Hard (C1)");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(drawer).toBeInTheDocument();
  });
});

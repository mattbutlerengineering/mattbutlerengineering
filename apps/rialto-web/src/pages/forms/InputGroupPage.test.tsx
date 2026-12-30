import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InputGroupPage } from "./InputGroupPage";

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {};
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

function usageExample() {
  return screen.getByRole("heading", { name: "Usage Example" }).parentElement!;
}

describe("InputGroupPage usage example", () => {
  it("restores Channel to Speed and clears Min and Max on Reset", async () => {
    const user = userEvent.setup();
    render(<InputGroupPage />);

    const example = usageExample();
    const channel = within(example).getByRole("combobox", { name: "Channel" });
    const min = within(example).getByRole("textbox", { name: "Min value" });
    const max = within(example).getByRole("textbox", { name: "Max value" });

    await user.click(channel);
    await user.click(screen.getByRole("option", { name: "Throttle" }));
    await user.type(min, "10");
    await user.type(max, "20");

    expect(channel).toHaveTextContent("Throttle");
    expect(min).toHaveValue("10");
    expect(max).toHaveValue("20");

    await user.click(within(example).getByRole("button", { name: "Reset" }));

    expect(channel).toHaveTextContent("Speed");
    expect(min).toHaveValue("");
    expect(max).toHaveValue("");
  });

  it("resets the telemetry filter when Reset is activated with Enter", async () => {
    const user = userEvent.setup();
    render(<InputGroupPage />);

    const example = usageExample();
    const channel = within(example).getByRole("combobox", { name: "Channel" });
    const min = within(example).getByRole("textbox", { name: "Min value" });
    const max = within(example).getByRole("textbox", { name: "Max value" });

    await user.click(channel);
    await user.click(screen.getByRole("option", { name: "Throttle" }));
    await user.type(min, "10");
    await user.type(max, "20");

    within(example).getByRole("button", { name: "Reset" }).focus();
    await user.keyboard("{Enter}");

    expect(channel).toHaveTextContent("Speed");
    expect(min).toHaveValue("");
    expect(max).toHaveValue("");
  });
});

describe("InputGroupPage props table", () => {
  it("lists InputGroup props instead of an empty No data table", () => {
    render(<InputGroupPage />);

    const props = screen.getByRole("heading", { name: "Props" }).parentElement!;
    const table = within(props).getByRole("table");
    expect(within(table).queryByText("No data")).not.toBeInTheDocument();
    expect(within(table).getAllByRole("row").length).toBeGreaterThan(1);
    expect(within(table).getByText("aria-label")).toBeInTheDocument();
  });
});

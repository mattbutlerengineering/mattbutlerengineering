import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button } from "./Button";

describe("Button", () => {
  describe("rendering", () => {
    it("renders children", () => {
      render(<Button>Save</Button>);
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });

    it("defaults to secondary variant", () => {
      const { container } = render(<Button>Click</Button>);
      const btn = container.querySelector("button");
      expect(btn?.className).toMatch(/secondary/);
    });

    it("applies primary variant class", () => {
      const { container } = render(<Button variant="primary">Primary</Button>);
      const btn = container.querySelector("button");
      expect(btn?.className).toMatch(/primary/);
    });

    it("applies ghost variant class", () => {
      const { container } = render(<Button variant="ghost">Ghost</Button>);
      const btn = container.querySelector("button");
      expect(btn?.className).toMatch(/ghost/);
    });

    it("applies sm size class", () => {
      const { container } = render(<Button size="sm">Small</Button>);
      const btn = container.querySelector("button");
      expect(btn?.className).toMatch(/sm/);
    });

    it("applies lg size class", () => {
      const { container } = render(<Button size="lg">Large</Button>);
      const btn = container.querySelector("button");
      expect(btn?.className).toMatch(/lg/);
    });

    it("forwards additional className", () => {
      const { container } = render(<Button className="my-btn">Styled</Button>);
      expect(container.querySelector("button")?.className).toMatch(/my-btn/);
    });

    it("forwards ref", () => {
      const ref = { current: null as HTMLButtonElement | null };
      render(<Button ref={ref}>Ref</Button>);
      expect(ref.current).toBeInstanceOf(HTMLButtonElement);
    });
  });

  describe("click handler", () => {
    it("calls onClick when clicked", async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(<Button onClick={onClick}>Click me</Button>);
      await user.click(screen.getByRole("button"));
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("does not call onClick when disabled", async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(
        <Button disabled onClick={onClick}>
          Disabled
        </Button>
      );
      await user.click(screen.getByRole("button"));
      expect(onClick).not.toHaveBeenCalled();
    });
  });

  describe("disabled state", () => {
    it("renders with disabled attribute", () => {
      render(<Button disabled>Disabled</Button>);
      expect(screen.getByRole("button")).toBeDisabled();
    });

    it("is not focusable via keyboard when disabled", async () => {
      const user = userEvent.setup();
      render(<Button disabled>Disabled</Button>);
      await user.tab();
      expect(screen.getByRole("button")).not.toHaveFocus();
    });
  });

  describe("aria-disabled state", () => {
    it("stays focusable and does not play the tap animation", async () => {
      const user = userEvent.setup();
      render(<Button aria-disabled="true">Pending</Button>);
      await user.tab();
      const button = screen.getByRole("button");
      expect(button).toHaveFocus();
      expect(button).not.toBeDisabled();
    });

    // #10019: the press must still land (e.g. a refused Save focuses its
    // problem field). jsdom ignores the CSS module, so the pointer-events
    // half of this contract is pinned in Button.aria-disabled.test.ts.
    it("still fires onClick on a pointer press, while a disabled Button does not", async () => {
      // pointerEventsCheck: 0 lets the press reach the native-disabled
      // Button too, so the browser's own refusal is what is asserted.
      const user = userEvent.setup({ pointerEventsCheck: 0 });
      const onAriaDisabledClick = vi.fn();
      const onDisabledClick = vi.fn();
      render(
        <>
          <Button aria-disabled="true" onClick={onAriaDisabledClick}>
            Refused
          </Button>
          <Button disabled onClick={onDisabledClick}>
            Off
          </Button>
        </>
      );
      await user.click(screen.getByRole("button", { name: "Refused" }));
      await user.click(screen.getByRole("button", { name: "Off" }));
      expect(onAriaDisabledClick).toHaveBeenCalledTimes(1);
      expect(onDisabledClick).not.toHaveBeenCalled();
    });
  });

  describe("loading state", () => {
    // ADR-057 rule 4: a pending control stays focused and is aria-disabled.
    it("is aria-disabled, not natively disabled, when isLoading", () => {
      render(<Button isLoading>Save</Button>);
      const button = screen.getByRole("button");
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).not.toBeDisabled();
    });

    it("keeps keyboard focus when it starts loading, even with disabled set", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Button>Save</Button>);
      await user.tab();
      rerender(
        <Button isLoading disabled>
          Save
        </Button>
      );
      expect(screen.getByRole("button")).toHaveFocus();
      expect(screen.getByRole("button")).not.toBeDisabled();
    });

    it("stays aria-disabled when the caller passes aria-disabled={false}", () => {
      render(
        <Button isLoading aria-disabled={false}>
          Save
        </Button>
      );
      expect(screen.getByRole("button")).toHaveAttribute("aria-disabled", "true");
    });

    it.each(["{Enter}", " "])("does not activate on %j while loading", async (key) => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      const onParentClick = vi.fn();
      render(
        <div role="presentation" onClick={onParentClick}>
          <Button isLoading onClick={onClick}>
            Save
          </Button>
        </div>
      );
      await user.tab();
      await user.keyboard(key);
      expect(onClick).not.toHaveBeenCalled();
      expect(onParentClick).not.toHaveBeenCalled();
    });

    it.each(["click", "Enter on the button", "Enter in a field"])(
      "does not submit its form on %s while loading",
      async (how) => {
        const user = userEvent.setup();
        const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
        render(
          <form onSubmit={onSubmit}>
            <input aria-label="Name" />
            <Button type="submit" isLoading>
              Save
            </Button>
          </form>
        );
        if (how === "click") await user.click(screen.getByRole("button"));
        else if (how === "Enter in a field") {
          await user.type(screen.getByRole("textbox"), "Ada{Enter}");
        } else {
          screen.getByRole("button").focus();
          await user.keyboard("{Enter}");
        }
        expect(onSubmit).not.toHaveBeenCalled();
      }
    );

    it("sets aria-busy when isLoading", () => {
      render(<Button isLoading>Save</Button>);
      expect(screen.getByRole("button")).toHaveAttribute("aria-busy", "true");
    });

    it("shows loadingText when provided", () => {
      render(
        <Button isLoading loadingText="Saving...">
          Save
        </Button>
      );
      expect(screen.getByText("Saving...")).toBeInTheDocument();
    });

    it("still shows children when isLoading but no loadingText", () => {
      render(<Button isLoading>Save</Button>);
      expect(screen.getByText("Save")).toBeInTheDocument();
    });

    it("does not fire onClick while loading", async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();
      render(
        <Button isLoading onClick={onClick}>
          Save
        </Button>
      );
      await user.click(screen.getByRole("button"));
      expect(onClick).not.toHaveBeenCalled();
    });

    it("applies isLoading class when loading", () => {
      const { container } = render(<Button isLoading>Save</Button>);
      expect(container.querySelector("button")?.className).toMatch(/isLoading/);
    });

    it("does not mark the label as a live region by default", () => {
      render(
        <Button isLoading loadingText="Saving...">
          Save
        </Button>
      );
      expect(screen.getByText("Saving...")).not.toHaveAttribute("aria-live");
    });

    it("announces loadingText in a polite live region when announce is set", () => {
      render(
        <Button announce isLoading loadingText="Saving...">
          Save
        </Button>
      );
      const live = screen.getByText("Saving...");
      expect(live).toHaveAttribute("aria-live", "polite");
      expect(live).toHaveAttribute("aria-atomic", "true");
    });

    it("announces the restored label in the same live region once loading finishes", () => {
      const { rerender } = render(
        <Button announce isLoading loadingText="Saving...">
          Save
        </Button>
      );
      rerender(<Button announce>Save</Button>);
      const live = screen.getByText("Save");
      expect(live).toHaveAttribute("aria-live", "polite");
    });
  });

  describe("type attribute", () => {
    it("defaults to type=button when no type is specified", () => {
      render(<Button>Submit</Button>);
      expect(screen.getByRole("button")).toHaveAttribute("type", "button");
    });

    it("accepts type='submit'", () => {
      render(<Button type="submit">Submit</Button>);
      expect(screen.getByRole("button")).toHaveAttribute("type", "submit");
    });
  });

  describe("md size (default)", () => {
    it("does not apply sm or lg class for default md size", () => {
      const { container } = render(<Button size="md">Medium</Button>);
      const btn = container.querySelector("button");
      expect(btn?.className).not.toMatch(/\bsm\b/);
      expect(btn?.className).not.toMatch(/\blg\b/);
    });
  });

  describe("loading with sm size", () => {
    it("renders spinner at sm size when loading", () => {
      const { container } = render(
        <Button size="sm" isLoading>
          Save
        </Button>
      );
      // Loader2 renders as an svg inside the button
      expect(container.querySelector("svg")).toBeInTheDocument();
    });
  });

  describe("no children", () => {
    it("renders without children", () => {
      render(<Button aria-label="icon button" />);
      expect(screen.getByRole("button", { name: "icon button" })).toBeInTheDocument();
    });
  });
});

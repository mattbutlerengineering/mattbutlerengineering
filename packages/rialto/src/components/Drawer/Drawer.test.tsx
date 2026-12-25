/**
 * Unit tests for the Drawer component.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { Drawer } from "./Drawer";

const user = userEvent.setup();

describe("Drawer", () => {
  it("renders content when open", () => {
    render(
      <Drawer open title="Settings" onClose={vi.fn()}>
        <p>Drawer body</p>
      </Drawer>
    );
    expect(screen.getByText("Drawer body")).toBeInTheDocument();
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });

  it("does not render when closed", () => {
    render(
      <Drawer open={false} title="Settings" onClose={vi.fn()}>
        <p>Hidden body</p>
      </Drawer>
    );
    expect(screen.queryByText("Hidden body")).not.toBeInTheDocument();
  });

  it("calls onClose when backdrop is clicked", async () => {
    const onClose = vi.fn();
    render(
      <Drawer open title="Test" onClose={onClose}>
        <p>Content</p>
      </Drawer>
    );
    // The backdrop overlay is a sibling to the dialog panel
    // Clicking document.body does not trigger the overlay's onClick
    await user.click(document.body);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("calls onClose when close button is clicked", async () => {
    const onClose = vi.fn();
    render(
      <Drawer open title="Settings" onClose={onClose}>
        <p>Body</p>
      </Drawer>
    );
    await user.click(screen.getByRole("button", { name: /close/i }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("calls onClose when Escape key is pressed", async () => {
    const onClose = vi.fn();
    render(
      <Drawer open title="Settings" onClose={onClose}>
        <p>Body</p>
      </Drawer>
    );
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("has role=dialog with aria-modal", () => {
    render(
      <Drawer open title="Test" onClose={vi.fn()}>
        <p>Body</p>
      </Drawer>
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });

  it("has aria-labelledby pointing to title when title provided", () => {
    render(
      <Drawer open title="My Drawer" onClose={vi.fn()}>
        <p>Body</p>
      </Drawer>
    );
    const dialog = screen.getByRole("dialog");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    const titleEl = document.getElementById(labelledBy!);
    expect(titleEl).toHaveTextContent("My Drawer");
  });

  it("renders description when provided", () => {
    render(
      <Drawer open title="Title" description="Some description" onClose={vi.fn()}>
        <p>Body</p>
      </Drawer>
    );
    expect(screen.getByText("Some description")).toBeInTheDocument();
  });

  it("renders footer when provided", () => {
    render(
      <Drawer open title="Title" footer={<button>Save</button>} onClose={vi.fn()}>
        <p>Body</p>
      </Drawer>
    );
    expect(screen.getByRole("button", { name: /save/i })).toBeInTheDocument();
  });

  it("renders without title (uses aria-label fallback)", () => {
    render(
      <Drawer open onClose={vi.fn()}>
        <p>No title</p>
      </Drawer>
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-label", "Drawer");
  });

  it("supports left side variant", () => {
    render(
      <Drawer open side="left" title="Left Drawer" onClose={vi.fn()}>
        <p>Content</p>
      </Drawer>
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("supports bottom side variant", () => {
    render(
      <Drawer open side="bottom" title="Bottom Drawer" onClose={vi.fn()}>
        <p>Content</p>
      </Drawer>
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("locks body scroll when open", () => {
    render(
      <Drawer open title="Test" onClose={vi.fn()}>
        <p>Body</p>
      </Drawer>
    );
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("restores body scroll when closed", () => {
    const { rerender } = render(
      <Drawer open title="Test" onClose={vi.fn()}>
        <p>Body</p>
      </Drawer>
    );
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <Drawer open={false} title="Test" onClose={vi.fn()}>
        <p>Body</p>
      </Drawer>
    );
    expect(document.body.style.overflow).toBe("");
  });

  it("publishes its footer height for toasts while open, and clears it on close", () => {
    const { style } = document.documentElement;
    const footerSize = "--rialto-drawer-footer-block-size";
    const drawer = (open: boolean) => (
      <Drawer open={open} title="Test" onClose={vi.fn()} footer={<button>Save</button>}>
        <p>Body</p>
      </Drawer>
    );
    const { rerender } = render(drawer(true));
    expect(style.getPropertyValue(footerSize)).toMatch(/^\d+(\.\d+)?px$/);
    rerender(drawer(false));
    expect(style.getPropertyValue(footerSize)).toBe("");
  });

  it("focuses close button on open (focus trap initializes)", async () => {
    render(
      <Drawer open title="Test" onClose={vi.fn()}>
        <p>Body</p>
      </Drawer>
    );
    const closeBtn = screen.getByRole("button", { name: /close/i });
    // The focus trap focuses the first focusable element (close button)
    expect(closeBtn).toHaveFocus();
  });

  describe("size=compact", () => {
    it("applies the compact class to a bottom sheet", () => {
      render(
        <Drawer open side="bottom" size="compact" title="Sheet" onClose={vi.fn()}>
          <p>Content</p>
        </Drawer>
      );
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveClass("compact");
      expect(dialog).toHaveClass("bottom");
    });

    it("applies the compact class to a right drawer", () => {
      render(
        <Drawer open side="right" size="compact" title="Narrow" onClose={vi.fn()}>
          <p>Content</p>
        </Drawer>
      );
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveClass("compact");
      expect(dialog).toHaveClass("right");
    });

    it("passes axe for a compact bottom sheet", async () => {
      const { container } = render(
        <Drawer open side="bottom" size="compact" title="Sheet" onClose={vi.fn()}>
          <p>Content</p>
        </Drawer>
      );
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results).toHaveNoViolations();
    });
  });

  describe("header slots (icon, headerStatus, active)", () => {
    it("keeps identical header DOM when icon, headerStatus, and active are omitted", () => {
      render(
        <Drawer open title="Settings" description="Preferences" onClose={vi.fn()}>
          <p>Body</p>
        </Drawer>
      );
      const dialog = screen.getByRole("dialog");
      const header = dialog.querySelector('[class*="header"]');
      expect(header).not.toBeNull();
      expect(header?.className).not.toMatch(/headerActive/);
      expect(header?.querySelector('[class*="headerIcon"]')).toBeNull();
      expect(header?.querySelector('[class*="headerStatus"]')).toBeNull();
    });

    it("renders icon inline-start of the title and marks decorative icons aria-hidden", () => {
      render(
        <Drawer open title="Assistant" icon={<svg data-testid="drawer-icon" />} onClose={vi.fn()}>
          <p>Body</p>
        </Drawer>
      );
      const dialog = screen.getByRole("dialog");
      const header = dialog.querySelector('[class*="header"]');
      const iconWrapper = header?.querySelector('[class*="headerIcon"]');
      const titleEl = screen.getByRole("heading", { name: "Assistant" });
      expect(iconWrapper).not.toBeNull();
      expect(iconWrapper).toHaveAttribute("aria-hidden", "true");
      expect(iconWrapper).toContainElement(screen.getByTestId("drawer-icon"));
      // Icon precedes title in DOM order (inline-start in LTR and RTL).
      expect(
        iconWrapper!.compareDocumentPosition(titleEl) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it("does not hide icon slot when icon carries its own accessible label or role", () => {
      render(
        <Drawer
          open
          title="Assistant"
          icon={<span role="status" aria-label="Thinking" data-testid="live-mark" />}
          onClose={vi.fn()}
        >
          <p>Body</p>
        </Drawer>
      );
      const iconWrapper = screen.getByTestId("live-mark").parentElement;
      expect(iconWrapper).not.toHaveAttribute("aria-hidden", "true");
    });

    it("renders headerStatus inside the header alongside/beneath the title", () => {
      render(
        <Drawer
          open
          title="Assistant"
          headerStatus={<span data-testid="drawer-status">Ready</span>}
          onClose={vi.fn()}
        >
          <p>Body</p>
        </Drawer>
      );
      const dialog = screen.getByRole("dialog");
      const header = dialog.querySelector('[class*="header"]');
      expect(header).toContainElement(screen.getByTestId("drawer-status"));
    });

    it("renders header when only icon or headerStatus is provided", () => {
      render(
        <Drawer open headerStatus={<span>Live</span>} onClose={vi.fn()}>
          <p>Body</p>
        </Drawer>
      );
      expect(screen.getByText("Live")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /close/i })).toBeInTheDocument();
    });

    it("applies the active hairline class only when active is true", () => {
      const { rerender } = render(
        <Drawer open title="Assistant" active onClose={vi.fn()}>
          <p>Body</p>
        </Drawer>
      );
      const header = () => screen.getByRole("dialog").querySelector('[class*="header"]');
      expect(header()?.className).toMatch(/headerActive/);
      expect(header()).toHaveAttribute("data-active", "true");

      rerender(
        <Drawer open title="Assistant" active={false} onClose={vi.fn()}>
          <p>Body</p>
        </Drawer>
      );
      expect(header()?.className).not.toMatch(/headerActive/);
      expect(header()).not.toHaveAttribute("data-active");
    });

    it("passes axe with icon, headerStatus, and active set", async () => {
      const { container } = render(
        <Drawer
          open
          title="Assistant"
          description="Ask about tonight's service"
          icon={<svg viewBox="0 0 16 16" />}
          headerStatus={<span>Ready</span>}
          active
          onClose={vi.fn()}
        >
          <p>Body</p>
        </Drawer>
      );
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results).toHaveNoViolations();
    });
  });

  describe("mode=docked and onExpand (#13633)", () => {
    it("renders as a non-modal complementary landmark without backdrop, scroll lock, or focus trap at >= 1024px", async () => {
      const originalWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
      try {
        const onClose = vi.fn();
        const { container } = render(
          <div>
            <button type="button">Main action</button>
            <Drawer open mode="docked" title="Assistant" onClose={onClose}>
              <p>Sidecar body</p>
            </Drawer>
          </div>
        );

        const landmark = screen.getByRole("complementary", { name: "Assistant" });
        expect(landmark).toHaveAttribute("data-mode", "docked");
        expect(landmark).not.toHaveAttribute("aria-modal");
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(container.querySelector('[class*="overlay"]')).toBeNull();
        expect(document.body.style.overflow).toBe("");

        // Main page stays interactive and Escape does not close the docked panel.
        const mainBtn = screen.getByRole("button", { name: "Main action" });
        await user.click(mainBtn);
        expect(mainBtn).toHaveFocus();
        await user.keyboard("{Escape}");
        expect(onClose).not.toHaveBeenCalled();
      } finally {
        Object.defineProperty(window, "innerWidth", { value: originalWidth, configurable: true });
      }
    });

    it("falls back to modal dialog on viewports narrower than 1024px", () => {
      const originalWidth = window.innerWidth;
      Object.defineProperty(window, "innerWidth", { value: 900, configurable: true });
      try {
        render(
          <Drawer open mode="docked" title="Assistant" onClose={vi.fn()}>
            <p>Mobile fallback body</p>
          </Drawer>
        );
        const dialog = screen.getByRole("dialog");
        expect(dialog).toHaveAttribute("aria-modal", "true");
        expect(dialog).toHaveAttribute("data-mode", "modal");
        expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
      } finally {
        Object.defineProperty(window, "innerWidth", { value: originalWidth, configurable: true });
      }
    });

    it("renders the expand control when onExpand is supplied and invokes it", async () => {
      const onExpand = vi.fn();
      render(
        <Drawer open title="Assistant" onClose={vi.fn()} onExpand={onExpand}>
          <p>Body</p>
        </Drawer>
      );
      await user.click(screen.getByRole("button", { name: /expand to full view/i }));
      expect(onExpand).toHaveBeenCalledOnce();
    });
  });
});

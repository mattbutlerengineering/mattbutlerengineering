import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { PageHeader } from "./PageHeader";

describe("PageHeader", () => {
  describe("rendering", () => {
    it("renders as header element", () => {
      render(<PageHeader title="Account Settings" />);
      expect(screen.getByRole("banner")).toBeInTheDocument();
    });

    it("renders title as h1 by default", () => {
      render(<PageHeader title="Account Settings" />);
      expect(
        screen.getByRole("heading", { level: 1, name: "Account Settings" })
      ).toBeInTheDocument();
    });

    it("renders title with the provided headingLevel", () => {
      render(<PageHeader title="Settings" headingLevel={2} />);
      expect(screen.getByRole("heading", { level: 2, name: "Settings" })).toBeInTheDocument();
    });

    it("renders breadcrumbs when provided", () => {
      render(
        <PageHeader
          title="Settings"
          breadcrumbs={[{ label: "Home", href: "/" }, { label: "Settings" }]}
        />
      );
      expect(screen.getByText("Home")).toBeInTheDocument();
      expect(screen.getAllByText("Settings").length).toBeGreaterThan(0);
    });

    it("names the breadcrumb nav with breadcrumbLabel so several headers stay landmark-unique", () => {
      render(
        <PageHeader
          title="Settings"
          breadcrumbs={[{ label: "Home", href: "/" }, { label: "Settings" }]}
          breadcrumbLabel="Settings breadcrumb"
        />
      );
      expect(screen.getByRole("navigation", { name: "Settings breadcrumb" })).toBeInTheDocument();
    });

    it("does not render breadcrumbs when not provided", () => {
      render(<PageHeader title="Settings" />);
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    });

    it("renders actions when provided", () => {
      render(<PageHeader title="Settings" actions={<button>Save</button>} />);
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });

    it("renders meta content", () => {
      render(<PageHeader title="Settings" meta={<span>v1.2.3</span>} />);
      expect(screen.getByText("v1.2.3")).toBeInTheDocument();
    });

    it("renders children below title row", () => {
      render(
        <PageHeader title="Settings">
          <p>Extra content</p>
        </PageHeader>
      );
      expect(screen.getByText("Extra content")).toBeInTheDocument();
    });

    it("applies custom className", () => {
      const { container } = render(<PageHeader title="Settings" className="custom-header" />);
      expect(container.querySelector(".custom-header")).toBeInTheDocument();
    });
  });

  describe("ref forwarding", () => {
    it("forwards ref to header element", () => {
      const ref = { current: null as HTMLElement | null };
      render(<PageHeader ref={ref} title="Settings" />);
      expect(ref.current).toBeInstanceOf(HTMLElement);
    });
  });

  describe("mobile actions", () => {
    it("wraps actions on narrow screens instead of hiding them", () => {
      const css = readFileSync(path.join(__dirname, "PageHeader.module.css"), "utf8");
      const mediaMatch = /@media\s*\(max-width:\s*768px\)\s*\{([\s\S]*?)\n\}/.exec(css);
      expect(mediaMatch?.[1]).toBeTruthy();
      const actionsMatch = /\.actions\s*\{([^}]*)\}/.exec(mediaMatch![1]!);
      expect(actionsMatch?.[1]).toBeTruthy();
      const actionsBlock = actionsMatch![1]!;
      expect(actionsBlock).not.toMatch(/display:\s*none/);
      expect(actionsBlock).toMatch(/margin-inline-start:\s*0/);
      expect(actionsBlock).toMatch(/flex-wrap:\s*wrap/);
    });
  });

  describe("accessibility", () => {
    it("passes axe", async () => {
      const { container } = render(
        <PageHeader
          title="Account Settings"
          breadcrumbs={[{ label: "Home", href: "/" }, { label: "Settings" }]}
          actions={<button>Save</button>}
        />
      );
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results).toHaveNoViolations();
    });
  });
});

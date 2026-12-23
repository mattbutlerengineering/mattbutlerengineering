import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { Footer } from "./Footer";
import type { FooterColumn } from "./Footer";

const columns: FooterColumn[] = [
  {
    title: "Product",
    links: [
      { label: "Docs", href: "/docs" },
      { label: "Changelog", href: "/changelog" },
    ],
  },
  {
    title: "Company",
    links: [{ label: "About", href: "/about" }],
  },
];

describe("Footer", () => {
  describe("minimal variant (default)", () => {
    it("renders a footer element", () => {
      render(<Footer>Copyright 2026</Footer>);
      expect(screen.getByRole("contentinfo")).toBeInTheDocument();
    });

    it("renders children in minimal mode", () => {
      render(<Footer>Copyright 2026</Footer>);
      expect(screen.getByText("Copyright 2026")).toBeInTheDocument();
    });

    it("applies minimal class by default", () => {
      const { container } = render(<Footer>Content</Footer>);
      expect(container.querySelector("footer")?.className).toMatch(/minimal/);
    });
  });

  describe("rich variant", () => {
    it("defaults the links nav label to 'Footer links'", () => {
      render(<Footer variant="rich" columns={columns} />);
      expect(screen.getByRole("navigation", { name: "Footer links" })).toBeInTheDocument();
    });

    it("accepts a linksLabel override so multiple footers have unique nav names", () => {
      render(<Footer variant="rich" columns={columns} linksLabel="Acme footer links" />);
      expect(screen.getByRole("navigation", { name: "Acme footer links" })).toBeInTheDocument();
    });

    it("renders column titles as h2 headings by default", () => {
      render(<Footer variant="rich" columns={columns} />);
      expect(screen.getByRole("heading", { level: 2, name: "Product" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: "Company" })).toBeInTheDocument();
    });

    it("renders column titles using columnHeadingLevel when provided", () => {
      render(<Footer variant="rich" columns={columns} columnHeadingLevel={3} />);
      expect(screen.getByRole("heading", { level: 3, name: "Product" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 3, name: "Company" })).toBeInTheDocument();
    });

    it("accepts ReactNode copyright content such as inline legal links", () => {
      render(
        <Footer
          variant="rich"
          copyright={
            <>
              © 2026 Venue · <a href="/privacy">Privacy</a>
            </>
          }
        />
      );
      expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    });

    it("renders column links", () => {
      render(<Footer variant="rich" columns={columns} />);
      expect(screen.getByRole("link", { name: "Docs" })).toHaveAttribute("href", "/docs");
      expect(screen.getByRole("link", { name: "About" })).toHaveAttribute("href", "/about");
    });

    it("renders copyright text when provided", () => {
      render(<Footer variant="rich" copyright="2026 Rialto" />);
      expect(screen.getByText("2026 Rialto")).toBeInTheDocument();
    });

    it("renders default logo text when no logo prop", () => {
      render(<Footer variant="rich" />);
      // Default logo contains "Rialto" text split with accent span
      const footer = screen.getByRole("contentinfo");
      expect(footer.textContent).toMatch(/Rialto/);
    });

    it("renders custom logo when provided", () => {
      render(<Footer variant="rich" logo={<span>MyBrand</span>} />);
      expect(screen.getByText("MyBrand")).toBeInTheDocument();
    });

    it("renders footer navigation when columns provided", () => {
      render(<Footer variant="rich" columns={columns} />);
      expect(screen.getByRole("navigation", { name: /footer links/i })).toBeInTheDocument();
    });

    it("does not render navigation when no columns", () => {
      render(<Footer variant="rich" />);
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    });

    it("applies rich class", () => {
      const { container } = render(<Footer variant="rich" />);
      expect(container.querySelector("footer")?.className).toMatch(/rich/);
    });
  });

  describe("className and ref", () => {
    it("forwards custom className", () => {
      const { container } = render(<Footer className="my-footer">Content</Footer>);
      expect(container.querySelector("footer")?.className).toMatch(/my-footer/);
    });

    it("forwards ref to the footer element", () => {
      const ref = { current: null as HTMLElement | null };
      render(<Footer ref={ref}>Content</Footer>);
      expect(ref.current).toBeInstanceOf(HTMLElement);
    });
  });

  describe("accessibility", () => {
    it("passes axe for rich footer with headings and ReactNode copyright", async () => {
      const { container } = render(
        <Footer
          variant="rich"
          columns={columns}
          copyright={
            <>
              © 2026 Venue · <a href="/privacy">Privacy</a>
            </>
          }
        />
      );
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results).toHaveNoViolations();
    });
  });
});

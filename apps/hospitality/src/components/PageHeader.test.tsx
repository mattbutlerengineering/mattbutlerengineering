import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import { PageHeader } from "./PageHeader.js";
import { PageResourceContext } from "../resource-identity/PageResourceContext.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  // The resource chip reads the icon registry; no glyph is enough here.
  getIcon: () => undefined,
  // Renders the `as` tag and forwards tabIndex, the two things rialto's Text does that PageHeader relies on.
  Text: ({
    children,
    as = "span",
    tabIndex,
    ...props
  }: {
    children: React.ReactNode;
    as?: keyof React.JSX.IntrinsicElements;
    tabIndex?: number;
    variant?: string;
    color?: string;
  }) => {
    const Tag = as;
    return (
      <Tag
        data-testid="text"
        data-as={as}
        data-variant={props.variant}
        data-color={props.color}
        tabIndex={tabIndex}
      >
        {children}
      </Tag>
    );
  },
  Stack: ({ children }: { children: React.ReactNode }) => <div data-testid="stack">{children}</div>,
}));

describe("PageHeader", () => {
  it("should render the title", () => {
    render(<PageHeader title="Test Title" />);
    expect(screen.getByText("Test Title")).toBeDefined();
  });

  it("should render title with display variant", () => {
    render(<PageHeader title="Test Title" />);
    const text = screen.getByTestId("text");
    expect(text.getAttribute("data-variant")).toBe("display");
    expect(text.getAttribute("data-color")).toBe("primary");
  });

  it("should render description when provided", () => {
    render(<PageHeader title="Test Title" description="Test description" />);
    expect(screen.getByText("Test description")).toBeDefined();
  });

  it("should not render description when not provided", () => {
    render(<PageHeader title="Test Title" />);
    const texts = screen.getAllByTestId("text");
    expect(texts).toHaveLength(1);
  });

  it("should render description with caption variant", () => {
    render(<PageHeader title="Test Title" description="Test description" />);
    const texts = screen.getAllByTestId("text");
    const description = texts.find((t) => t.getAttribute("data-variant") === "caption");
    expect(description).toBeDefined();
    expect(description?.getAttribute("data-color")).toBe("secondary");
  });

  it("renders the aside at the inline-end when provided", () => {
    const { container } = render(<PageHeader title="Dashboard" aside={<span>Sign</span>} />);
    const aside = container.querySelector(".aside");
    expect(aside).not.toBeNull();
    expect(aside?.contains(screen.getByText("Sign"))).toBe(true);
    expect(container.firstElementChild?.classList.contains("withAside")).toBe(true);
  });

  it("adds no aside wrapper when omitted", () => {
    const { container } = render(<PageHeader title="Dashboard" />);
    expect(container.querySelector(".aside")).toBeNull();
    expect(container.querySelector(".withAside")).toBeNull();
  });

  it("renders the title as the page's only h1, focusable programmatically via tabIndex=-1", () => {
    const { container } = render(<PageHeader title="Timeline" description="Tonight" />);

    const headings = container.querySelectorAll("h1");
    expect(headings).toHaveLength(1);
    const h1 = headings[0] as HTMLHeadingElement;
    expect(h1).toHaveTextContent("Timeline");
    expect(h1).toHaveAttribute("tabindex", "-1");

    h1.focus();
    expect(document.activeElement).toBe(h1);
  });
});

describe("programmatic focus outline (#10263)", () => {
  // jsdom does not apply CSS modules, so the rule is pinned from the source (same approach as below).
  const css = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "PageHeader.module.css"),
    "utf-8"
  );

  it("hides the outline on the tabindex=-1 title only, scoped under .header", () => {
    const rules = [...css.matchAll(/([^{}]*)\{([^}]*outline:\s*none[^}]*)\}/g)];
    expect(rules).toHaveLength(1);
    const selector = rules[0]?.[1]?.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    // :focus (not :focus-visible): script focus after a keyboard action would otherwise still draw the ring.
    expect(selector).toBe('.header h1[tabindex="-1"]:focus');
  });

  it("still moves focus to the title for screen readers", () => {
    render(<PageHeader title="Availability" />);
    const h1 = screen.getByRole("heading", { level: 1 });
    h1.focus();
    expect(document.activeElement).toBe(h1);
  });

  it("leaves interactive controls in the aside without any outline override", () => {
    const { container } = render(
      <PageHeader title="Availability" aside={<button>Close</button>} />
    );
    expect(container.querySelector("button")).not.toHaveAttribute("tabindex", "-1");
  });
});

describe("vertical spend above content (#6367 WO-3)", () => {
  const css = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "PageHeader.module.css"),
    "utf-8"
  );
  const headerRule = css.match(/\.header\s*\{([^}]*)\}/)?.[1] ?? "";

  it("keeps a --rialto-space-xs (8px) gap below the breadcrumb bar, which cancels the content padding", () => {
    expect(headerRule).toMatch(/margin-block-start:\s*var\(--rialto-space-xs\)/);
  });

  it("separates the title block from content with --rialto-space-md", () => {
    expect(headerRule).toMatch(/margin-block-end:\s*var\(--rialto-space-md\)/);
  });

  it("keeps a phone's aside on the title's row only when asked (Availability's header actions)", () => {
    expect(css).toMatch(/\.asideBesideTitle\s*\{[^}]*display:\s*flex/);
    const { container } = render(
      <PageHeader title="Availability" aside={<button>Close…</button>} />
    );
    expect(container.firstElementChild?.className).not.toMatch(/asideBesideTitle/);
    const { container: beside } = render(
      <PageHeader title="Availability" aside={<button>Close…</button>} asideBesideTitle />
    );
    expect(beside.firstElementChild?.className).toMatch(/asideBesideTitle/);
  });

  it("drops a phone's aside below the title rather than squeezing the title (#8864: es-MX hub h1 hidden)", () => {
    const beside = css.match(/\.asideBesideTitle\s*\{([^}]*)\}/)?.[1] ?? "";
    // A wrapping row: the title keeps its own width, never a zero-minimum grid track.
    expect(beside).toMatch(/flex-wrap:\s*wrap/);
    expect(beside).not.toMatch(/minmax\(0,\s*1fr\)/);
    // The aside asks for only its narrowest form, so it shares the title's row whenever that fits.
    const aside = css.match(/\.asideBesideTitle \.aside\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(aside).toMatch(/flex:\s*1 1 0/);
    expect(aside).toMatch(/min-inline-size:\s*min-content/);
  });

  describe("resource identity", () => {
    it("renders no chip and no edge when the page names no resource (no provider)", () => {
      const { container } = render(<PageHeader title="Plain" />);
      expect(container.querySelector("[data-resource]")).toBeNull();
      expect(container.firstElementChild?.hasAttribute("data-identity-edge")).toBe(false);
    });

    it("renders no chip and no edge when the context is null", () => {
      const { container } = render(
        <PageResourceContext.Provider value={null}>
          <PageHeader title="Plain" />
        </PageResourceContext.Provider>
      );
      expect(container.querySelector("[data-resource]")).toBeNull();
      expect(container.firstElementChild?.hasAttribute("data-identity-edge")).toBe(false);
    });

    it("shrinks the header chip from 32px to 28px at phone width (ux.md: 32 page header, 28 on a phone)", () => {
      expect(css).toMatch(
        /@media \(max-width: 767px\)\s*\{\s*\.titleRow > svg\s*\{[^}]*inline-size:\s*28px;[^}]*block-size:\s*28px;[^}]*\}/
      );
      const { container } = render(
        <PageResourceContext.Provider value="waitlist">
          <PageHeader title="Waitlist" />
        </PageResourceContext.Provider>
      );
      expect(container.querySelector("svg")?.getAttribute("width")).toBe("32");
    });

    it("applies the edge class only when a resource is set (the forced-colors mask has no var() fallback)", () => {
      const none = render(<PageHeader title="Plain" />);
      expect(none.container.firstElementChild?.classList.contains("edge")).toBe(false);
      none.unmount();
      const set = render(
        <PageResourceContext.Provider value="waitlist">
          <PageHeader title="Waitlist" />
        </PageResourceContext.Provider>
      );
      expect(set.container.firstElementChild?.classList.contains("edge")).toBe(true);
    });

    it("keeps the header edge visible under forced colors in a system color", () => {
      const edgeCss = readFileSync(
        resolve(
          dirname(fileURLToPath(import.meta.url)),
          "../resource-identity/identity-edge.module.css"
        ),
        "utf-8"
      );
      const forced = /@media \(forced-colors: active\)\s*\{([\s\S]*?\n\})/.exec(edgeCss)?.[1] ?? "";
      expect(forced).toContain(".edge::before");
      expect(forced).toMatch(/background:\s*CanvasText/);
      // .edge is only applied when the page names a resource, so the token is always set here and
      // the mask needs no fallback (a fallback inside a gradient trips no-decorative-gradient).
      expect(forced).toMatch(/mask:\s*linear-gradient\(var\(--rialto-identity-edge\)\s+0\s+0\)/);
    });

    it("renders the resource chip beside the title and marks the edge", () => {
      const { container } = render(
        <PageResourceContext.Provider value="floorPlan">
          <PageHeader title="Floor plans" />
        </PageResourceContext.Provider>
      );
      expect(container.querySelector('[data-resource="floorPlan"]')).not.toBeNull();
      expect(container.firstElementChild?.hasAttribute("data-identity-edge")).toBe(true);
      expect(screen.getByText("Floor plans").tagName).toBe("H1");
    });
  });
});

describe("space between actions (#15345)", () => {
  // The layout audit measures this in a browser, but it does not run in CI.
  const css = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "PageHeader.module.css"),
    "utf-8"
  );

  it("sets a gap between several actions passed straight to the aside", () => {
    const rule = css.match(/\.aside:has\(> :nth-child\(2\)\)\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/display:\s*flex/);
    expect(rule).toMatch(/gap:\s*var\(--rialto-space-sm\)/);
  });
});

describe("page width (ADR-086 rule 3)", () => {
  it("takes the page body's width, so its actions end where the content ends", () => {
    const { container } = render(<PageHeader title="Settings" width="form" />);
    expect(container.firstElementChild).toHaveAttribute("data-width", "form");
  });

  it("caps at the same widths as PageBody", () => {
    const caps = (file: string) =>
      [
        ...readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), file), "utf-8").matchAll(
          /\[data-width="(\w+)"\]\s*\{\s*max-inline-size:\s*([^;]+);/g
        ),
      ].map(([, width, cap]) => `${width} ${cap}`);
    expect(caps("PageHeader.module.css")).toEqual(caps("PageBody.module.css"));
    expect(caps("PageBody.module.css")).toEqual(["reading 48rem", "form 40rem"]);
  });
});

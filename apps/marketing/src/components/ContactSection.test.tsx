import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { ContactSection } from "./ContactSection.js";

type MockProps = {
  children?: ReactNode;
  whileHover?: unknown;
  transition?: unknown;
  variants?: unknown;
  initial?: unknown;
  animate?: unknown;
};
type HeadingMockProps = MockProps & { level?: number };

let mockReducedMotion = false;
let capturedLinkMotion: Array<{ whileHover: unknown; transition: unknown }> = [];

vi.mock("framer-motion", () => ({
  motion: new Proxy(
    {},
    {
      // Motion elements must keep their DOM tag and attributes — the anchors
      // under test are `motion.a`, and their href/rel/target are the contract.
      get: (_target, tag: string) => {
        const MotionComponent = ({
          children,
          whileHover,
          transition,
          variants: _variants,
          initial: _initial,
          animate: _animate,
          ...rest
        }: MockProps) => {
          if (tag === "a") {
            capturedLinkMotion.push({ whileHover, transition });
          }
          const Tag = tag as "a" | "div";
          return <Tag {...rest}>{children}</Tag>;
        };
        return MotionComponent;
      },
    }
  ),
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMotionPreset: () => ({ reduced: mockReducedMotion }),
  Heading: ({ children, level = 2 }: HeadingMockProps) => {
    const Tag = `h${level}` as "h1" | "h2" | "h3";
    return <Tag>{children}</Tag>;
  },
  Text: ({ children }: MockProps) => <p>{children}</p>,
  Stack: ({ children }: MockProps) => <div>{children}</div>,
  useScrollReveal: () => ({
    ref: vi.fn(),
    controls: { start: vi.fn(), set: vi.fn(), subscribe: vi.fn(), stop: vi.fn(), mount: vi.fn() },
  }),
  staggerReveal: { container: {}, item: {} },
  boop: { scale: 1.05, transition: {} },
}));

describe("ContactSection", () => {
  beforeEach(() => {
    mockReducedMotion = false;
    capturedLinkMotion = [];
  });

  it("renders a plain 'Elsewhere' heading instead of a sales pitch", () => {
    render(<ContactSection />);
    expect(screen.getByRole("heading", { level: 2, name: "Elsewhere" })).toBeInTheDocument();
    expect(screen.queryByText(/let's build something together/i)).not.toBeInTheDocument();
  });

  it("offers exactly the three ways to reach out", () => {
    render(<ContactSection />);
    const labels = screen.getAllByRole("link").map((link) => link.textContent);
    expect(labels).toEqual(["GitHub", "LinkedIn", "Email"]);
  });

  it("opens off-site profiles safely in a new tab", () => {
    render(<ContactSection />);
    for (const label of ["GitHub", "LinkedIn"]) {
      const link = screen.getByRole("link", { name: new RegExp(label, "i") });
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("links email as a mailto rather than a clipboard widget", () => {
    render(<ContactSection />);
    expect(screen.getByRole("link", { name: /email/i }).getAttribute("href")).toMatch(/^mailto:/);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("honors useMotionPreset reduced motion by disabling hover scale and using zero-duration transition", () => {
    render(<ContactSection />);
    expect(capturedLinkMotion).toHaveLength(3);
    for (const entry of capturedLinkMotion) {
      expect(entry).toEqual({ whileHover: { scale: 1.05 }, transition: {} });
    }

    capturedLinkMotion = [];
    mockReducedMotion = true;
    render(<ContactSection />);
    expect(capturedLinkMotion).toHaveLength(3);
    for (const entry of capturedLinkMotion) {
      expect(entry).toEqual({ whileHover: undefined, transition: { duration: 0 } });
    }
  });
});

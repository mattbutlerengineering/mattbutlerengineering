import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { Timeline, type TimelineEvent } from "./Timeline";

const events: TimelineEvent[] = [
  { title: "Race Start", timestamp: "14:00", status: "completed" },
  {
    title: "Pit Window",
    timestamp: "14:24",
    status: "active",
    description: "Undercut window open",
  },
  { title: "Safety Car", timestamp: "14:38", status: "error" },
  { title: "Finish", timestamp: "15:01", status: "upcoming" },
];

describe("Timeline", () => {
  describe("rendering", () => {
    it("renders a list container", () => {
      render(<Timeline events={events} />);
      expect(screen.getByRole("list", { name: "Timeline" })).toBeInTheDocument();
    });

    it("renders all event items", () => {
      render(<Timeline events={events} />);
      const items = screen.getAllByRole("listitem");
      expect(items).toHaveLength(4);
    });

    it("renders event titles", () => {
      render(<Timeline events={events} />);
      expect(screen.getByText("Race Start")).toBeInTheDocument();
      expect(screen.getByText("Pit Window")).toBeInTheDocument();
      expect(screen.getByText("Safety Car")).toBeInTheDocument();
      expect(screen.getByText("Finish")).toBeInTheDocument();
    });

    it("renders event description when provided", () => {
      render(<Timeline events={events} />);
      expect(screen.getByText("Undercut window open")).toBeInTheDocument();
    });

    it("does not render description element when not provided", () => {
      render(<Timeline events={[{ title: "No Desc", status: "upcoming" }]} />);
      const item = screen.getByRole("listitem");
      expect(item.querySelectorAll("[class*='description']")).toHaveLength(0);
    });

    it("renders timestamps", () => {
      render(<Timeline events={events} />);
      expect(screen.getByText("14:00")).toBeInTheDocument();
      expect(screen.getByText("14:24")).toBeInTheDocument();
    });

    it("renders empty events array gracefully", () => {
      render(<Timeline events={[]} />);
      expect(screen.getByRole("list")).toBeInTheDocument();
    });
  });

  describe("status classes", () => {
    it("applies completed class for completed status", () => {
      render(<Timeline events={[{ title: "Done", status: "completed" }]} />);
      const item = screen.getByRole("listitem");
      expect(item.className).toMatch(/completed/);
    });

    it("applies active class for active status", () => {
      render(<Timeline events={[{ title: "Active", status: "active" }]} />);
      const item = screen.getByRole("listitem");
      expect(item.className).toMatch(/active/);
    });

    it("applies error class for error status", () => {
      render(<Timeline events={[{ title: "Error", status: "error" }]} />);
      const item = screen.getByRole("listitem");
      expect(item.className).toMatch(/error/);
    });

    it("defaults to upcoming when no status specified", () => {
      render(<Timeline events={[{ title: "Upcoming" }]} />);
      const item = screen.getByRole("listitem");
      expect(item.className).not.toMatch(/completed|active|error/);
    });
  });

  describe("compact prop", () => {
    it("renders without error in compact mode", () => {
      render(<Timeline events={events} compact />);
      expect(screen.getAllByRole("listitem")).toHaveLength(4);
    });
  });

  describe("ref forwarding", () => {
    it("forwards ref to the container div", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(<Timeline ref={ref} events={events} />);
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe("compact class", () => {
    it("applies compact class when compact prop is true", () => {
      const { container } = render(<Timeline events={events} compact />);
      expect(container.firstElementChild?.className).toMatch(/compact/);
    });

    it("does not apply compact class by default", () => {
      const { container } = render(<Timeline events={events} />);
      expect(container.firstElementChild?.className).not.toMatch(/compact/);
    });
  });

  describe("className passthrough", () => {
    it("applies custom className to the container", () => {
      const { container } = render(<Timeline events={events} className="my-timeline" />);
      expect(container.firstElementChild?.className).toMatch(/my-timeline/);
    });
  });

  describe("empty events list", () => {
    it("renders container with no items when events is empty", () => {
      render(<Timeline events={[]} />);
      expect(screen.queryAllByRole("listitem")).toHaveLength(0);
      expect(screen.getByRole("list")).toBeInTheDocument();
    });
  });

  describe("missing timestamp", () => {
    it("renders without crashing when timestamp is omitted", () => {
      render(<Timeline events={[{ title: "No Time", status: "upcoming" }]} />);
      expect(screen.getByText("No Time")).toBeInTheDocument();
    });
  });

  // F31: the connector is a real element rendered only between two events, so
  // the last event (and a lone event) can never grow a stray stub below it.
  describe("connector (F31)", () => {
    const connectors = (root: ParentNode) => root.querySelectorAll("[data-timeline-connector]");

    it("draws one connector between each pair of events and none after the last", () => {
      render(<Timeline events={events} />);
      const items = screen.getAllByRole("listitem");
      expect(connectors(document)).toHaveLength(events.length - 1);
      items.slice(0, -1).forEach((item) => expect(connectors(item)).toHaveLength(1));
      expect(connectors(items[items.length - 1]!)).toHaveLength(0);
    });

    it("draws no connector for a single event", () => {
      render(<Timeline events={[{ title: "Only", status: "completed" }]} />);
      expect(connectors(document)).toHaveLength(0);
    });

    it("renders no events and no connector for zero events", () => {
      render(<Timeline events={[]} />);
      expect(screen.queryAllByRole("listitem")).toHaveLength(0);
      expect(connectors(document)).toHaveLength(0);
    });

    it("draws no connector after the last event in RTL or compact layouts", () => {
      render(
        <div dir="rtl">
          <Timeline events={events.slice(0, 2)} compact />
        </div>
      );
      const items = screen.getAllByRole("listitem");
      expect(connectors(items[0]!)).toHaveLength(1);
      expect(connectors(items[1]!)).toHaveLength(0);
    });

    it("hides the connector from assistive tech", () => {
      render(<Timeline events={events} />);
      connectors(document).forEach((c) => expect(c).toHaveAttribute("aria-hidden", "true"));
    });

    describe("geometry", () => {
      const css = fs.readFileSync(path.join(__dirname, "Timeline.module.css"), "utf-8");
      const rule = (selector: string): string => {
        const match = new RegExp(`(?:^|\\n)${selector}\\s*\\{([^}]*)\\}`).exec(css);
        if (!match?.[1]) throw new Error(`no rule for ${selector} in Timeline.module.css`);
        return match[1];
      };

      it("starts under the node and reaches past the item gap to the next node", () => {
        const connector = rule("\\.connector");
        expect(connector).toMatch(/bottom:\s*calc\(-1 \* var\(--timeline-gap\)/);
        expect(rule("\\.item")).toMatch(/padding-bottom:\s*var\(--timeline-gap\)/);
        expect(rule("\\.compact \\.item")).toMatch(/--timeline-gap:\s*var\(--rialto-space-md\)/);
      });

      it("centres on the node in either direction without a physical offset", () => {
        const connector = rule("\\.connector");
        expect(connector).toMatch(/inset-inline:\s*0/);
        expect(connector).toMatch(/margin-inline:\s*auto/);
        expect(connector).not.toMatch(/translateX|left:|right:/);
      });
    });
  });

  describe("accessibility", () => {
    it("has no a11y violations", async () => {
      const { container } = render(<Timeline events={events} />);
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });
  });
});

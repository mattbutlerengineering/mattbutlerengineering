import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { MessageMarkdown } from "./MessageMarkdown";

describe("MessageMarkdown", () => {
  it("renders plain text unchanged", () => {
    render(<MessageMarkdown text="Nothing is booked tonight." />);
    expect(screen.getByText("Nothing is booked tonight.")).toBeInTheDocument();
  });

  it("renders **bold** as strong text without the asterisks", () => {
    const { container } = render(<MessageMarkdown text="Table **T5** is occupied." />);
    expect(container.querySelector("strong")).toHaveTextContent("T5");
    expect(container).not.toHaveTextContent("**");
  });

  it("renders *italic* and `code` inline", () => {
    const { container } = render(<MessageMarkdown text="Use *care* with `VIP` tags." />);
    expect(container.querySelector("em")).toHaveTextContent("care");
    expect(container.querySelector("code")).toHaveTextContent("VIP");
  });

  it("renders dash and star bullets as one list", () => {
    render(<MessageMarkdown text={"Open tables:\n- B1\n- B2\n* T3"} />);
    expect(screen.getByText("Open tables:")).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(["B1", "B2", "T3"]);
    expect(screen.getAllByRole("list")).toHaveLength(1);
  });

  it("renders numbered lines as an ordered list", () => {
    const { container } = render(<MessageMarkdown text={"1. Seat them\n2. Take drinks"} />);
    expect(container.querySelector("ol")).not.toBeNull();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Seat them",
      "Take drinks",
    ]);
  });

  it("formats inline marks inside list items", () => {
    const { container } = render(<MessageMarkdown text="- **Nov 3**: confirmed" />);
    expect(container.querySelector("li strong")).toHaveTextContent("Nov 3");
  });

  it("splits blank-line-separated text into paragraphs", () => {
    const { container } = render(<MessageMarkdown text={"First part.\n\nSecond part."} />);
    expect(container.querySelectorAll("p")).toHaveLength(2);
  });

  it("renders a markdown heading as emphasised text, not a heading element", () => {
    const { container } = render(<MessageMarkdown text="## Tonight" />);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(container.querySelector("strong")).toHaveTextContent("Tonight");
    expect(container).not.toHaveTextContent("#");
  });

  it("never turns HTML in the text into elements", () => {
    const { container } = render(<MessageMarkdown text={'<img src=x onerror="alert(1)"> hi'} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent('<img src=x onerror="alert(1)"> hi');
  });

  it("leaves an unclosed marker as literal text", () => {
    const { container } = render(<MessageMarkdown text="2 * 3 is 6 and **open" />);
    expect(container).toHaveTextContent("2 * 3 is 6 and **open");
    expect(container.querySelector("strong")).toBeNull();
  });

  it("keeps the numbers of a numbered list broken by blank or nested lines", () => {
    const { container } = render(
      <MessageMarkdown text={"1. Smith\n\n2. Jones\n   - party of 4\n3. Lee"} />
    );

    const starts = [...container.querySelectorAll("ol")].map((list) => list.start);
    expect(starts).toEqual([1, 2, 3]);
  });

  describe("citations", () => {
    const sources = [
      { id: "r1", label: "Reservation for Avery Chen", href: "/reservations/r1" },
      { id: "g1", label: "Guest note" },
    ];

    it("turns [^1] into a numbered chip that opens the record", () => {
      render(<MessageMarkdown text="Avery booked for four.[^1]" sources={sources} />);
      expect(
        screen.getByRole("link", { name: "Source 1: Reservation for Avery Chen" })
      ).toHaveAttribute("href", "/reservations/r1");
      expect(screen.queryByText(/\[\^1\]/)).not.toBeInTheDocument();
    });

    it("renders a source with no href as a non-link chip", () => {
      render(<MessageMarkdown text="Allergic to nuts [^2]" sources={sources} />);
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(screen.getByText("Source 2: Guest note")).toBeInTheDocument();
    });

    it("leaves a citation with no matching source as typed", () => {
      render(<MessageMarkdown text="Unknown [^3] and [^1]" sources={sources.slice(0, 1)} />);
      expect(screen.getByText(/\[\^3\]/)).toBeInTheDocument();
      expect(screen.getAllByRole("link")).toHaveLength(1);
    });

    it("leaves [^1] as typed when the message has no sources", () => {
      render(<MessageMarkdown text="Plain [^1]" />);
      expect(screen.getByText(/\[\^1\]/)).toBeInTheDocument();
    });

    it("never renders an unsafe href as a link, and keeps HTML as text", () => {
      render(
        <MessageMarkdown
          text="<b>x</b>[^1]"
          sources={[{ id: "x", label: "Bad", href: "javascript:alert(1)" }]}
        />
      );
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(screen.getByText(/<b>x<\/b>/)).toBeInTheDocument();
    });

    it("works inside list items", () => {
      render(<MessageMarkdown text={"- Booked [^1]"} sources={sources} />);
      expect(screen.getByRole("listitem")).toContainElement(screen.getByRole("link"));
    });

    it("passes preview and highlight callback through to SourceChip", async () => {
      const user = userEvent.setup();
      const onHighlight = vi.fn();
      render(
        <MessageMarkdown
          text="Booked.[^1]"
          onHighlightRecord={onHighlight}
          sources={[
            {
              id: "r42",
              kind: "reservation",
              label: "Reservation for Avery Chen",
              href: "/reservations/r42",
              preview: { title: "Avery Chen", subtitle: "Party of 4" },
            },
          ]}
        />
      );
      const link = screen.getByRole("link", { name: "Source 1: Reservation for Avery Chen" });
      await user.hover(link);
      expect(onHighlight).toHaveBeenLastCalledWith({ kind: "reservation", id: "r42" });
      await user.unhover(link);
      expect(onHighlight).toHaveBeenLastCalledWith(null);
    });
  });
});

describe("MessageMarkdown long content", () => {
  const longList = Array.from({ length: 25 }, (_, i) => `- Booking ${i + 1}`).join("\n");

  it("shows the first 10 items of a long list with a count and an expand control", async () => {
    const user = userEvent.setup();
    render(<MessageMarkdown text={longList} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    const more = screen.getByRole("button", { name: "Show 15 more" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);
    expect(screen.getAllByRole("listitem")).toHaveLength(25);
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  it("leaves a short list alone", () => {
    render(<MessageMarkdown text={"- A\n- B"} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("collapses a very long reply behind Show more and expands it", async () => {
    const user = userEvent.setup();
    const { container } = render(<MessageMarkdown text={"word ".repeat(400)} />);
    const toggle = screen.getByRole("button", { name: "Show more" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelector("[data-collapsed]")).toHaveAttribute("data-collapsed", "true");
    await user.click(toggle);
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(container.querySelector("[data-collapsed]")).toHaveAttribute("data-collapsed", "false");
  });

  it("does not collapse a short reply", () => {
    render(<MessageMarkdown text="Nothing is booked tonight." />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

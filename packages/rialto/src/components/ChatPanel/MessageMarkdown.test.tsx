import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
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
});

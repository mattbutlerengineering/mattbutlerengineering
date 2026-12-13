import { createRef } from "react";
/**
 * Unit tests for AgentLabel: a keyboard-reachable AI badge that explains what the agent did.
 */
import { describe, it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentLabel } from "./AgentLabel";

describe("AgentLabel", () => {
  it("is a button in the tab order that opens what the agent did, its data and a verify note", async () => {
    const user = userEvent.setup();
    render(
      <AgentLabel did="Moved the party to table 4" dataUsed={["Floor plan", "Tonight's covers"]} />
    );
    const badge = screen.getByRole("button", { name: /AI/ });
    await user.tab();
    expect(badge).toHaveFocus();
    expect(badge).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{Enter}");
    expect(badge).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("dialog");
    expect(panel).toHaveTextContent("Moved the party to table 4");
    expect(panel).toHaveTextContent("Floor plan");
    expect(panel).toHaveTextContent("Tonight's covers");
    expect(panel).toHaveTextContent(/check these results/i);
  });

  it("closes on Escape and returns focus to the badge", async () => {
    const user = userEvent.setup();
    render(<AgentLabel did="Booked a table" />);
    const badge = screen.getByRole("button", { name: /AI/ });
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    // Focus is restored on the next frame, after the exit animation.
    await waitFor(() => expect(badge).toHaveFocus());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("is not a button when there is nothing to explain", () => {
    render(<AgentLabel />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("AI")).toBeInTheDocument();
  });

  it("treats an empty data list as no content", () => {
    render(<AgentLabel dataUsed={[]} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("lists the data it used only when given", async () => {
    const user = userEvent.setup();
    render(<AgentLabel did="Booked a table" />);
    await user.click(screen.getByRole("button", { name: /AI/ }));
    expect(screen.queryByText(/data it used/i)).not.toBeInTheDocument();
  });

  it("takes a custom badge text and ref", () => {
    render(<AgentLabel label="Agent" did="Booked a table" />);
    expect(screen.getByRole("button", { name: /Agent/ })).toBeInTheDocument();
  });

  it("forwards its ref with and without detail", () => {
    const plain = createRef<HTMLDivElement>();
    const detailed = createRef<HTMLDivElement>();
    render(
      <>
        <AgentLabel ref={plain} />
        <AgentLabel ref={detailed} did="Booked a table" />
      </>
    );
    expect(plain.current).toBeInstanceOf(HTMLElement);
    expect(detailed.current).toBeInstanceOf(HTMLElement);
  });
});

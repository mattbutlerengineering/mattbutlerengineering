import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RialtoProvider } from "@mattbutlerengineering/rialto";
import { AgentRunReviewExamplePage, STEP_MS } from "./AgentRunReviewExamplePage.js";
import { RUN_FRAMES } from "./agent-run.js";

const renderPage = () =>
  render(
    <RialtoProvider>
      <AgentRunReviewExamplePage />
    </RialtoProvider>
  );

const runToReview = () => {
  fireEvent.click(screen.getByRole("button", { name: /proceed/i }));
  for (let i = 0; i < RUN_FRAMES.length; i += 1) act(() => vi.advanceTimersByTime(STEP_MS));
};

describe("AgentRunReviewExamplePage", () => {
  afterEach(() => vi.useRealTimers());

  it("starts at the plan and announces nothing has run", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 2, name: "Plan" })).toBeInTheDocument();
    expect(screen.getByTestId("run-status")).toHaveTextContent(/nothing has run/i);
  });

  it("moves through run, review and apply, focusing each stage heading", () => {
    vi.useFakeTimers();
    renderPage();
    runToReview();
    expect(screen.getByRole("heading", { level: 2, name: "Review" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    expect(screen.getByRole("heading", { level: 2, name: "Applied" })).toHaveFocus();
    expect(screen.getByTestId("run-status")).toHaveTextContent(/applied/i);
    expect(screen.getByRole("button", { name: /undo/i })).toBeInTheDocument();
  });

  it("keeps workers and timeout at 1 or more and never applies a negative or zero value", async () => {
    vi.useFakeTimers();
    renderPage();
    runToReview();
    vi.useRealTimers();
    const user = userEvent.setup();

    const workers = screen.getByRole("spinbutton", { name: /test workers/i });
    const timeout = screen.getByRole("spinbutton", { name: /job timeout/i });

    await user.clear(workers);
    await user.type(workers, "1");
    await user.tab();
    expect(screen.getAllByRole("button", { name: "Decrease" })[0]).toBeDisabled();

    await user.clear(workers);
    await user.type(workers, "-3");
    await user.clear(timeout);
    await user.type(timeout, "-5");
    await user.click(screen.getByRole("button", { name: /confirm/i }));

    expect(screen.getByRole("heading", { level: 2, name: "Applied" })).toBeInTheDocument();
    expect(screen.queryByText("-3")).not.toBeInTheDocument();
    expect(screen.queryByText("-5")).not.toBeInTheDocument();
    expect(screen.getByText("Test workers").nextElementSibling).toHaveTextContent("1");
    expect(screen.getByText("Job timeout (minutes)").nextElementSibling).toHaveTextContent("1");
  });

  it("can be cancelled and started again", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(screen.getByTestId("run-status")).toHaveTextContent(/cancelled/i);
    fireEvent.click(screen.getByRole("button", { name: /start again/i }));
    expect(screen.getByRole("heading", { level: 2, name: "Plan" })).toBeInTheDocument();
  });
});

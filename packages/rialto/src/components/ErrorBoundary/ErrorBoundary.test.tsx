import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) throw new Error("test error");
  return <div>child content</div>;
}

describe("ErrorBoundary", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("renders children when no error", () => {
    render(
      <ErrorBoundary>
        <div>safe content</div>
      </ErrorBoundary>
    );
    expect(screen.getByText("safe content")).toBeInTheDocument();
  });

  it("renders default fallback on error", () => {
    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>
    );
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(screen.getByText(/unexpected error/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /refresh/i })).toBeInTheDocument();
  });

  it("renders custom fallback when provided", () => {
    render(
      <ErrorBoundary fallback={<div>custom error ui</div>}>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>
    );
    expect(screen.getByText("custom error ui")).toBeInTheDocument();
    expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument();
  });

  it("calls onError callback with error and info", () => {
    const onError = vi.fn();
    render(
      <ErrorBoundary onError={onError}>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>
    );
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(Error);
    expect(onError.mock.calls[0]![0].message).toBe("test error");
  });

  it("has role=alert on default fallback", () => {
    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("moves focus to the default fallback container on error and Tab lands on Refresh", async () => {
    const user = userEvent.setup();
    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("tabindex", "-1");
    expect(alert).toHaveFocus();

    await user.tab();
    expect(screen.getByRole("button", { name: /refresh/i })).toHaveFocus();
  });

  it("renders the default fallback heading as an h1", () => {
    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Something went wrong" })
    ).toBeInTheDocument();
  });

  it("renders the fallback heading at the level given by headingLevel", () => {
    render(
      <ErrorBoundary headingLevel={2}>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Something went wrong" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("refresh button calls window.location.reload", async () => {
    const reloadMock = vi.fn();
    Object.defineProperty(window, "location", {
      value: { reload: reloadMock },
      writable: true,
    });

    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>
    );

    await userEvent.click(screen.getByRole("button", { name: /refresh/i }));
    expect(reloadMock).toHaveBeenCalledOnce();
  });

  it("renders Try again and resets the boundary in place when onReset is provided", async () => {
    const user = userEvent.setup();
    const reloadMock = vi.fn();
    Object.defineProperty(window, "location", {
      value: { reload: reloadMock },
      writable: true,
    });

    let shouldThrow = true;
    function FlakyChild() {
      if (shouldThrow) throw new Error("boom");
      return <div>recovered content</div>;
    }

    const onReset = vi.fn(() => {
      shouldThrow = false;
    });

    const { container } = render(
      <ErrorBoundary onReset={onReset}>
        <FlakyChild />
      </ErrorBoundary>
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveFocus();
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();

    const tryAgain = screen.getByRole("button", { name: /try again/i });
    expect(screen.queryByRole("button", { name: /refresh/i })).not.toBeInTheDocument();

    await user.tab();
    expect(tryAgain).toHaveFocus();

    await user.click(tryAgain);
    expect(onReset).toHaveBeenCalledOnce();
    expect(reloadMock).not.toHaveBeenCalled();
    expect(screen.getByText("recovered content")).toBeInTheDocument();
  });
});

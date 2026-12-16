import { StrictMode } from "react";
import { describe, it, expect, afterEach } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { useMainContentFocus } from "./main-content-focus.js";

function Probe({
  pathname,
  hash = "",
  loading = false,
}: {
  pathname: string;
  hash?: string;
  loading?: boolean;
}) {
  useMainContentFocus(pathname, hash);
  return (
    <main id="main-content" tabIndex={-1}>
      {loading ? <div data-route-fallback="" /> : <a href="/inside">Inside</a>}
    </main>
  );
}

function Shell({ pathname, phase }: { pathname: string; phase: "away" | "fallback" | "ready" }) {
  useMainContentFocus(pathname, "");
  if (phase === "away") return <div data-route-fallback="" />;
  return (
    <main id="main-content" tabIndex={-1}>
      {phase === "fallback" ? <div data-route-fallback="" /> : <a href="/inside">Inside</a>}
    </main>
  );
}

function main(): HTMLElement {
  const element = document.getElementById("main-content");
  if (!element) throw new Error("missing main");
  return element;
}

describe("useMainContentFocus", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  it("does not focus main on the initial load", () => {
    render(<Probe pathname="/components/button" />);
    expect(main()).not.toHaveFocus();
  });

  it("does not focus main on the initial load under StrictMode", () => {
    render(
      <StrictMode>
        <Probe pathname="/components/button" />
      </StrictMode>
    );
    expect(main()).not.toHaveFocus();
  });

  it("does not focus main when the path changes without a user navigation", () => {
    const { rerender } = render(<Probe pathname="/weekly" />);
    rerender(<Probe pathname="/" />);
    expect(main()).not.toHaveFocus();
  });

  it("focuses main after a click navigates to a page that is already ready", () => {
    const { rerender } = render(<Probe pathname="/" />);
    fireEvent.click(document.body);
    rerender(<Probe pathname="/components/input" />);
    expect(main()).toHaveFocus();
  });

  it("focuses main after a click navigation under StrictMode", () => {
    const { rerender } = render(
      <StrictMode>
        <Probe pathname="/" />
      </StrictMode>
    );
    fireEvent.click(document.body);
    rerender(
      <StrictMode>
        <Probe pathname="/components/input" />
      </StrictMode>
    );
    expect(main()).toHaveFocus();
  });

  it("waits out the route fallback so focus is not parked on an empty main", async () => {
    const { rerender } = render(<Probe pathname="/" />);
    fireEvent.click(document.body);
    rerender(<Probe pathname="/components/input" loading />);
    expect(main()).not.toHaveFocus();

    rerender(<Probe pathname="/components/input" />);
    await waitFor(() => expect(main()).toHaveFocus());
  });

  it("waits out the route fallback under StrictMode", async () => {
    const { rerender } = render(
      <StrictMode>
        <Probe pathname="/" />
      </StrictMode>
    );
    fireEvent.click(document.body);
    rerender(
      <StrictMode>
        <Probe pathname="/components/input" loading />
      </StrictMode>
    );
    expect(main()).not.toHaveFocus();

    rerender(
      <StrictMode>
        <Probe pathname="/components/input" />
      </StrictMode>
    );
    await waitFor(() => expect(main()).toHaveFocus());
  });

  it("focuses main once the next shell mounts it", async () => {
    const { rerender } = render(<Shell pathname="/" phase="ready" />);
    fireEvent.click(document.body);
    rerender(<Shell pathname="/demos/login" phase="away" />);
    expect(document.getElementById("main-content")).toBeNull();

    document.body.appendChild(document.createElement("span"));
    rerender(<Shell pathname="/demos/login" phase="fallback" />);
    expect(main()).not.toHaveFocus();

    rerender(<Shell pathname="/demos/login" phase="ready" />);
    await waitFor(() => expect(main()).toHaveFocus());
  });

  it("leaves a hash target for the browser to focus", () => {
    const { rerender } = render(<Probe pathname="/" />);
    fireEvent.click(document.body);
    rerender(<Probe pathname="/components/input" hash="#main-content" />);
    expect(main()).not.toHaveFocus();
  });

  it("does not move focus when only the hash changes", () => {
    const { rerender } = render(<Probe pathname="/components/button" />);
    fireEvent.click(document.body);
    rerender(<Probe pathname="/components/button" hash="#main-content" />);
    expect(main()).not.toHaveFocus();
  });

  it("focuses main after a browser history navigation", () => {
    const { rerender } = render(<Probe pathname="/components/button" />);
    window.dispatchEvent(new PopStateEvent("popstate"));
    rerender(<Probe pathname="/" />);
    expect(main()).toHaveFocus();
  });

  it("stops waiting when a hash appears before main is ready", async () => {
    const { rerender } = render(<Shell pathname="/" phase="ready" />);
    fireEvent.click(document.body);
    rerender(<Shell pathname="/demos/login" phase="away" />);

    window.location.hash = "#section";
    document.body.appendChild(document.createElement("span"));
    rerender(<Shell pathname="/demos/login" phase="ready" />);

    await waitFor(() => expect(document.getElementById("main-content")).not.toBeNull());
    expect(main()).not.toHaveFocus();
  });
});

describe("useMainContentFocus with a page that claims focus", () => {
  it("leaves focus to the element marked data-page-focus", () => {
    function Claimed({ pathname }: { pathname: string }) {
      useMainContentFocus(pathname, "");
      return (
        <main id="main-content" tabIndex={-1}>
          <h1 data-page-focus="">Page not found</h1>
        </main>
      );
    }
    const { rerender } = render(<Claimed pathname="/" />);
    fireEvent.click(document.body);
    rerender(<Claimed pathname="/nope" />);
    expect(main()).not.toHaveFocus();
  });
});

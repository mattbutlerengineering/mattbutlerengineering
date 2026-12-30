// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from "vitest";

const render = vi.fn();
const unmount = vi.fn();
const reportHandledError = vi.fn();
const failure = new DOMException("replaceState refused", "SecurityError");

vi.mock("react-dom/client", () => ({ createRoot: () => ({ render, unmount }) }));
vi.mock("@mbe/sentry/react", () => ({
  initSentry: vi.fn(),
  handleErrorBoundary: vi.fn(),
  reportHandledError,
}));
vi.mock("./history-scroll-restoration.js", () => ({
  installHistoryScrollRestoration: () => {
    throw failure;
  },
}));

describe("mountApp", () => {
  beforeAll(() => {
    // Stops the entry module mounting itself on import.
    Object.assign(window, { __mbeHost: true });
  });

  it("still renders when scroll restoration fails to install", async () => {
    const { mountApp } = await import("./main.js");

    const dispose = mountApp(document.createElement("div"));

    expect(render).toHaveBeenCalledTimes(1);
    expect(reportHandledError).toHaveBeenCalledWith(failure, "history-scroll-restoration");
    dispose();
    expect(unmount).toHaveBeenCalledTimes(1);
  });
});

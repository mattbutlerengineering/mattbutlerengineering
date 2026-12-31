// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

vi.mock("react-dom/client", () => ({ createRoot: () => ({ render: vi.fn(), unmount: vi.fn() }) }));
vi.mock("@mbe/sentry/react", () => ({
  initSentry: vi.fn(),
  handleErrorBoundary: vi.fn(),
  reportHandledError: vi.fn(),
}));

afterEach(() => {
  Reflect.deleteProperty(navigator, "serviceWorker");
  document.body.innerHTML = "";
});

it("a repeat visit keeps the site's own service worker (#15454)", async () => {
  const unregister = vi.fn(async () => true);
  const register = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register,
      getRegistrations: async () => [{ scope: `${window.location.origin}/`, unregister }],
    },
  });
  document.body.innerHTML = '<div id="root"></div>';

  await import("./main.js");
  await vi.waitFor(() => expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" }));

  expect(unregister).not.toHaveBeenCalled();
});

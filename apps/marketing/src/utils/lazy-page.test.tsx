import { Suspense } from "react";
import { act, render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { lazyPage } from "./lazy-page";

function Page() {
  return <p>the page</p>;
}

describe("lazyPage", () => {
  it("renders the named export of the loaded module", async () => {
    const Lazy = lazyPage(() => Promise.resolve({ Page }), "Page");
    render(
      <Suspense fallback={<p>loading</p>}>
        <Lazy />
      </Suspense>
    );
    expect(await screen.findByText("the page")).toBeDefined();
  });

  // installPreloadErrorReload calls preventDefault(), so Vite's preload helper
  // resolves the import with `undefined` while the reload is in flight. React.lazy
  // then used to throw on it (Sentry MATTBUTLERENGINEERING-M).
  it("keeps the fallback, without throwing, when the import resolves undefined", async () => {
    const Lazy = lazyPage(
      () => Promise.resolve(undefined as unknown as { Page: typeof Page }),
      "Page"
    );
    render(
      <Suspense fallback={<p>loading</p>}>
        <Lazy />
      </Suspense>
    );
    await act(async () => {
      // A zero-delay timer fires only after every macrotask already queued
      // ahead of it (including the import's own internal one) — a FIFO
      // guarantee, not a guessed duration, so this doesn't race the import
      // under load the way a fixed real-clock wait (e.g. `setTimeout(resolve,
      // 20)`) does. Same pattern as FactoryCanvas.test.tsx's flushPendingImport().
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText("loading")).toBeDefined();
  });
});

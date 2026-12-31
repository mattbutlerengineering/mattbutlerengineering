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

  // installStaleChunkReload calls preventDefault(), so Vite's preload helper
  // resolves the import with `undefined` while the reload is in flight. React.lazy
  // then used to throw on it (Sentry HOSPITALITY-1J).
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
      // Runs after every macrotask already queued, including the import's own.
      await new Promise((resolve) => setImmediate(resolve));
    });
    expect(screen.getByText("loading")).toBeDefined();
  });
});

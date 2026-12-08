import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";

/** Fires `beforeunload`, as closing or reloading the tab does; true when the browser would ask. */
export function tabCloseAsks(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

/** What the page behind the surface reads, so a test can tell Back went there. */
const PAGE_BEFORE = "Page before";

/** Renders a surface at `/here`, with `/before` behind it for Back to go to. */
export function renderWithBack(surface: ReactNode) {
  const router = createMemoryRouter(
    [
      { path: "/before", element: <p>{PAGE_BEFORE}</p> },
      { path: "/here", element: <main>{surface}</main> },
    ],
    { initialEntries: ["/before", "/here"], initialIndex: 1 }
  );
  render(<RouterProvider router={router} />);
  return router;
}

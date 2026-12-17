import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { NotFoundPage } from "./NotFoundPage.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  PaperTear: ({ children, lower }: { children: React.ReactNode; lower: React.ReactNode }) => (
    <div data-testid="paper-tear">
      {children}
      {lower}
    </div>
  ),
  Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Text: ({ children, as }: { children: React.ReactNode; as?: string }) => {
    return as === "h1" ? <h1 tabIndex={-1}>{children}</h1> : <p>{children}</p>;
  },
  Button: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
}));

function renderNotFoundPage() {
  return render(
    <MemoryRouter>
      <NotFoundPage />
    </MemoryRouter>
  );
}

describe("NotFoundPage", () => {
  it("renders the 404 heading", () => {
    renderNotFoundPage();
    expect(screen.getByRole("heading", { name: "404" })).toBeInTheDocument();
  });

  it("renders a message in the hospitality voice", () => {
    renderNotFoundPage();
    expect(screen.getByText(/This table's not on tonight's floor plan\./i)).toBeInTheDocument();
  });

  it("renders a link back to tonight's service pointing at /timeline", () => {
    renderNotFoundPage();
    const backLink = screen.getByText("Back to tonight's service");
    const anchor = backLink.closest("a");
    expect(anchor).toHaveAttribute("href", "/timeline");
  });

  it("renders one interactive element for the primary action, no button inside the link (#10116)", () => {
    const { container } = renderNotFoundPage();
    const link = screen.getByRole("link", { name: "Back to tonight's service" });
    expect(link).toHaveAttribute("href", "/timeline");
    expect(link.querySelector("button")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelectorAll('a, button, [tabindex]:not([tabindex="-1"])')).toHaveLength(
      1
    );
  });

  it("tears the page for staff and guests, keeping the way out on the sheet (#11298)", () => {
    for (const guest of [false, true]) {
      const { unmount } = render(
        <MemoryRouter>
          <NotFoundPage guest={guest} />
        </MemoryRouter>
      );
      const sheet = within(screen.getByTestId("paper-tear"));
      expect(sheet.getByRole("heading")).toBeInTheDocument();
      expect(sheet.getByRole("link")).toBeInTheDocument();
      unmount();
    }
  });

  it.each([false, true])("focuses the heading (guest: %s)", (guest) => {
    render(
      <MemoryRouter>
        <NotFoundPage guest={guest} />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading")).toHaveFocus();
  });

  describe("guest variant (#9990)", () => {
    it("says the page was not found and links home, with no staff wording", () => {
      render(
        <MemoryRouter>
          <NotFoundPage guest />
        </MemoryRouter>
      );
      expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Go to the home page" })).toHaveAttribute(
        "href",
        "/"
      );
      expect(screen.queryByText(/tonight's service/i)).toBeNull();
    });

    it("titles the tab as a missing page", () => {
      render(
        <MemoryRouter>
          <NotFoundPage guest />
        </MemoryRouter>
      );
      expect(document.title).toBe("Page not found - Matt Butler Engineering");
    });
  });
});

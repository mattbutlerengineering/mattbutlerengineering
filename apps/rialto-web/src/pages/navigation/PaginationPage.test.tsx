import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { PaginationPage } from "./PaginationPage.js";

// ---------------------------------------------------------------------------
// Behavioral mock of @mattbutlerengineering/rialto.
//
// The real package resolves to an unbuilt dist in worktrees, so — like every
// other app page test — we stub it. Pagination renders a real <nav> so the
// landmark-uniqueness assertion below exercises the same accessible-name
// contract axe checks against the live page.
// ---------------------------------------------------------------------------

vi.mock("@mattbutlerengineering/rialto", () => {
  const Text = ({ children }: { children?: ReactNode }) => <span>{children}</span>;
  const Stack = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Divider = () => <hr />;
  const DataList = () => <dl />;
  const Pagination = ({
    page,
    totalPages,
    onChange,
    ariaLabel,
  }: {
    page: number;
    totalPages: number;
    onChange: (page: number) => void;
    ariaLabel?: string;
  }) => (
    <nav aria-label={ariaLabel ?? "Pagination"}>
      <span>
        page {page} of {totalPages}
      </span>
      {Array.from({ length: totalPages }, (_, index) => index + 1).map((pageNumber) => (
        <button key={pageNumber} type="button" onClick={() => onChange(pageNumber)}>
          {pageNumber}
        </button>
      ))}
    </nav>
  );
  return { Text, Stack, Divider, DataList, Pagination };
});

vi.mock("../components/PropsTable", () => ({
  PropsTable: () => <table />,
}));

describe("PaginationPage — landmarks", () => {
  // axe landmark-unique: every demo Pagination is a nav landmark, so each needs its own name.
  it("gives every demo pagination control a unique nav name", () => {
    render(<PaginationPage />);
    const names = screen.getAllByRole("navigation").map((el) => el.getAttribute("aria-label"));
    expect(names.length).toBeGreaterThan(1);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("PaginationPage — demo isolation", () => {
  it("keeps Small Range on its own page when Usage Example jumps to page 15", async () => {
    const user = userEvent.setup();
    render(<PaginationPage />);

    const small = screen.getByRole("navigation", { name: "Small range pagination" });
    const usage = screen.getByRole("navigation", { name: "Usage example pagination" });
    const large = screen.getByRole("navigation", { name: "Large range with ellipsis pagination" });
    const veryLarge = screen.getByRole("navigation", { name: "Very large range pagination" });

    expect(small).toHaveTextContent("page 1 of 5");
    expect(usage).toHaveTextContent("page 1 of 15");

    await user.click(within(usage).getByRole("button", { name: "15" }));

    expect(usage).toHaveTextContent("page 15 of 15");
    expect(small).toHaveTextContent("page 1 of 5");
    expect(small).not.toHaveTextContent("page 15 of 5");
    expect(large).toHaveTextContent("page 7 of 20");
    expect(veryLarge).toHaveTextContent("page 50 of 100");
  });
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LatestStaffNote } from "./LatestStaffNote.js";

const note = (text: string, createdAt: string) => ({ text, createdAt, createdBy: "auth0|host" });

describe("LatestStaffNote (#15063)", () => {
  it("shows the newest note with its date, and says how many there are", () => {
    render(
      <LatestStaffNote
        notes={[
          note("Prefers Sam's section", "2025-02-01T18:00:00.000Z"),
          note("Offer an arm on the patio step", "2026-11-03T18:00:00.000Z"),
        ]}
      />
    );

    const group = screen.getByRole("group", { name: "Latest staff note, Nov 3, 2026 (2 in all)" });
    expect(group).toHaveTextContent("Offer an arm on the patio step");
    expect(group).not.toHaveTextContent("Prefers Sam's section");
  });

  it("calls a single note just that", () => {
    render(<LatestStaffNote notes={[note("Hates drafts", "2026-11-03T18:00:00.000Z")]} />);

    expect(screen.getByRole("group", { name: "Staff note, Nov 3, 2026" })).toHaveTextContent(
      "Hates drafts"
    );
  });

  it.each([undefined, null, [], [note("  ", "2026-11-03T18:00:00.000Z")]])(
    "shows nothing when there is none (%j)",
    (notes) => {
      const { container } = render(<LatestStaffNote notes={notes} />);
      expect(container).toBeEmptyDOMElement();
    }
  );
});

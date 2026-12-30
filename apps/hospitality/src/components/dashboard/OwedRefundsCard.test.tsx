import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { useOwedRefunds } from "../../hooks/useDeposits.js";
import { OwedRefundsCard } from "./OwedRefundsCard.js";

vi.mock("../../hooks/useDeposits.js", () => ({ useOwedRefunds: vi.fn() }));

const answer = (result: Partial<ReturnType<typeof useOwedRefunds>>) =>
  vi.mocked(useOwedRefunds).mockReturnValue({
    data: undefined,
    error: null,
    refetch: vi.fn(),
    ...result,
  } as ReturnType<typeof useOwedRefunds>);

const renderCard = () =>
  render(
    <MemoryRouter>
      <OwedRefundsCard venueId="venue-1" />
    </MemoryRouter>
  );

describe("OwedRefundsCard (#15137)", () => {
  beforeEach(() => vi.mocked(useOwedRefunds).mockReset());

  it("names each guest still owed money and links to the booking", () => {
    answer({
      data: [
        {
          reservationId: "res-9",
          guestName: "Ada",
          date: "2027-01-02",
          refundOwedCents: 2500,
          currency: "usd",
        },
      ],
    });
    renderCard();

    expect(screen.getByText("$25.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ada/ })).toHaveAttribute(
      "href",
      "/timeline?date=2027-01-02&selected=res-9"
    );
  });

  it("is hidden when nobody is owed anything", () => {
    answer({ data: [] });

    expect(renderCard().container).toBeEmptyDOMElement();
  });

  it("says so when the list could not be read", () => {
    answer({ error: new Error("offline") });
    renderCard();

    expect(screen.getByText("Couldn’t check for refunds still owed")).toBeInTheDocument();
  });
});

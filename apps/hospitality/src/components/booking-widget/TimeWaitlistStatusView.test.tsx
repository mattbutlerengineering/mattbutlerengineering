/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TimeWaitlistStatusView } from "./TimeWaitlistStatusView.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  Alert: ({ children, title }: any) => (
    <div data-testid="alert">
      {title}
      {children}
    </div>
  ),
  Text: ({ children, className }: any) => <span className={className}>{children}</span>,
  Heading: ({ children, className }: any) => <h3 className={className}>{children}</h3>,
}));

const timeWaitlistStatus = vi.fn();
const api = { publicVenue: { timeWaitlistStatus } } as any;

const JOINED = {
  statusToken: "tok-1",
  serviceDate: "2026-05-20",
  requestedTime: "19:00",
  partySize: 2,
  status: "WAITING" as const,
};

function renderStatus(props: Partial<React.ComponentProps<typeof TimeWaitlistStatusView>> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TimeWaitlistStatusView
        api={api}
        venueSlug="the-oak-table"
        joined={JOINED}
        onNewBooking={vi.fn()}
        {...props}
      />
    </QueryClientProvider>
  );
}

describe("TimeWaitlistStatusView", () => {
  it("does not promise a text message to a venue that can't send one", () => {
    renderStatus({ smsEnabled: false });
    expect(screen.queryByText(/we.ll text you/i)).not.toBeInTheDocument();
    expect(screen.getByText(/can.t text you right now/i)).toBeInTheDocument();
  });

  it("names the day the guest should arrive for a time after midnight (#14334)", () => {
    renderStatus({
      joined: { ...JOINED, serviceDate: "2026-05-22", requestedTime: "00:30" },
      startTime: "2026-05-23T00:30:00-04:00",
      venueTimezone: "America/New_York",
    });
    expect(screen.getByText(/Saturday, May 23/)).toBeInTheDocument();
  });

  it("shows the time the way the join form did (#14450)", () => {
    renderStatus();
    expect(screen.getByText(/7:00 PM/)).toBeInTheDocument();
    expect(screen.queryByText(/19:00/)).not.toBeInTheDocument();
  });

  it("says when an offer runs out, on the venue's clock, and that the table is not held (#15177)", async () => {
    timeWaitlistStatus.mockResolvedValue({
      ...JOINED,
      status: "OFFERED",
      offerExpiresAt: "2026-05-20T22:30:00.000Z",
      claimToken: "claim-1",
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TimeWaitlistStatusView
          api={api}
          venueSlug="the-oak-table"
          joined={{ ...JOINED, status: "OFFERED" as const }}
          venueTimezone="America/New_York"
          onClaim={vi.fn()}
          onNewBooking={vi.fn()}
        />
      </QueryClientProvider>
    );
    const deadline = await screen.findByText(/Claim it by 6:30\sPM/);
    expect(deadline).toHaveTextContent(/someone else could book it first/i);
  });

  it("promises a text message when the venue can send one", () => {
    renderStatus({ smsEnabled: true });
    expect(screen.getByText(/we.ll text you/i)).toBeInTheDocument();
  });
});

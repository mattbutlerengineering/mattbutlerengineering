import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import React from "react";
import { BOOKING_CHANNELS, type BookingSourceCounts } from "@mbe/types";
import { ChannelAttributionWidget } from "./ChannelAttributionWidget.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Card: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <div>
      {title && <h2>{title}</h2>}
      {children}
    </div>
  ),
  Text: ({ children, ...props }: { children?: React.ReactNode }) => (
    <span {...props}>{children}</span>
  ),
  EmptyState: ({ heading, description }: { heading?: string; description?: string }) => (
    <div>
      {heading ? <h2>{heading}</h2> : null}
      {description ? <p>{description}</p> : null}
    </div>
  ),
}));

const counts = (overrides: Partial<BookingSourceCounts> = {}): BookingSourceCounts => ({
  ...(Object.fromEntries(BOOKING_CHANNELS.map((c) => [c, 0])) as BookingSourceCounts),
  ...overrides,
});

describe("ChannelAttributionWidget", () => {
  it("shows an empty state, and no figures, for a day with no bookings", () => {
    render(<ChannelAttributionWidget bySource={counts()} />);

    expect(screen.getByText("No bookings for today yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("channel-direct")).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("always leads with direct and guest AI assistant bookings, even at zero", () => {
    render(<ChannelAttributionWidget bySource={counts({ staff: 2 })} />);

    expect(screen.getByTestId("channel-direct")).toHaveTextContent("0Direct link");
    expect(screen.getByTestId("channel-guest_agent")).toHaveTextContent("0Guest AI assistant");
  });

  it("lists the other channels that have bookings, largest first", () => {
    render(
      <ChannelAttributionWidget
        bySource={counts({ direct: 5, guest_agent: 3, qr: 1, staff: 4, unspecified: 2 })}
      />
    );

    expect(screen.getByTestId("channel-direct")).toHaveTextContent("5Direct link");
    expect(screen.getByTestId("channel-guest_agent")).toHaveTextContent("3Guest AI assistant");
    const rows = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Staff & walk-in4",
      "Not recorded2",
      "QR code1",
    ]);
  });

  it("has no list when every booking is direct or from an assistant", () => {
    render(<ChannelAttributionWidget bySource={counts({ direct: 1 })} />);

    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });
});

import { it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Venue } from "@mbe/types";
import { GoldenHour } from "./golden-hour.js";

window.HTMLElement.prototype.scrollIntoView = vi.fn();

let live: unknown;
const update = vi.fn().mockResolvedValue({ id: "booked", status: "COMPLETED" });
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({
    reservations: { update },
    availability: {
      goldenHour: async () =>
        live ?? {
          commitments: [
            {
              id: "booked",
              name: "Show",
              table: "Window",
              end: "2026-12-19T19:15:00Z",
              seated: true,
            },
          ],
        },
    },
  }),
}));
it("reminds staff and waits for explicit departure before completing", async () => {
  const client = new QueryClient();
  const view = (time: string) => (
    <QueryClientProvider client={client}>
      <GoldenHour
        venue={{ id: "venue", ianaTimezone: "UTC" } as Venue}
        date="2026-12-19"
        now={new Date("2026-12-19T" + time + ":00Z")}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(view("18:45"));
  expect(await screen.findByText(/Check on the table/)).toBeVisible();
  rerender(view("19:00"));
  expect(screen.getByText(/Offer the check/)).toBeVisible();
  rerender(view("19:15"));
  expect(screen.getByText(/Departure due/)).toBeVisible();
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Confirm departure/ }));
  await waitFor(() => expect(update).toHaveBeenCalledWith("booked", { status: "COMPLETED" }));
});

it("shows a yen venue's spend as entered, not 100 times too high", async () => {
  live = {
    commitments: [],
    openings: [
      {
        tableId: "t1",
        table: "Window",
        time: "2026-12-19T18:00:00Z",
        end: "2026-12-19T19:30:00Z",
        experience: { name: "Omakase", spend: 5000 },
      },
    ],
    history: [{ name: "Omakase", revenue: 5000, completed: 0, onTime: 0, delayed: 0 }],
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GoldenHour
        venue={{ id: "jp", ianaTimezone: "UTC", currencyCode: "JPY" } as Venue}
        date="2026-12-19"
      />
    </QueryClientProvider>
  );
  expect(await screen.findByText(/Omakase · ¥10,000/)).toBeInTheDocument();
  expect(screen.queryByText(/500,000/)).toBeNull();
});

it("lets a venue operator change party size with the accessible Select, not a native dropdown", async () => {
  live = {
    commitments: [],
    openings: [
      {
        tableId: "t1",
        table: "Window",
        time: "2026-12-19T18:00:00Z",
        end: "2026-12-19T19:30:00Z",
        experience: { name: "Omakase", spend: 50 },
      },
    ],
    history: [],
  };
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <GoldenHour
        venue={{ id: "venue", ianaTimezone: "UTC", currencyCode: "USD" } as Venue}
        date="2026-12-19"
      />
    </QueryClientProvider>
  );
  await screen.findByText(/Omakase/);
  expect(container.querySelector("select")).toBeNull();

  fireEvent.click(screen.getByRole("combobox", { name: "Party size" }));
  fireEvent.click(screen.getByRole("option", { name: "4" }));

  expect(await screen.findByText(/Omakase · \$200\.00/)).toBeInTheDocument();
});

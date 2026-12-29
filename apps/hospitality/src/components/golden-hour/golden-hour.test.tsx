import { beforeEach, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Venue } from "@mbe/types";
import { GoldenHour } from "./golden-hour.js";

window.HTMLElement.prototype.scrollIntoView = vi.fn();

let live: unknown;
let fails = false;
beforeEach(() => {
  fails = false;
});
const update = vi.fn().mockResolvedValue({ id: "booked", status: "COMPLETED" });
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({
    reservations: { update },
    availability: {
      goldenHour: async () => {
        if (fails) throw new Error("down");
        return (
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
          }
        );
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

const OPENING = {
  tableId: "t1",
  table: "Window",
  time: "2026-12-19T18:00:00Z",
  end: "2026-12-19T19:30:00Z",
  experience: { name: "Omakase", spend: 50 },
};

function renderPanel(client: QueryClient, now?: Date) {
  render(
    <QueryClientProvider client={client}>
      <GoldenHour
        venue={{ id: "venue", ianaTimezone: "UTC", currencyCode: "USD" } as Venue}
        date="2026-12-19"
        {...(now && { now })}
      />
    </QueryClientProvider>
  );
}

const noRetry = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

it("keeps the departures on screen when a refresh fails (#14700)", async () => {
  live = undefined;
  const client = noRetry();
  renderPanel(client, new Date("2026-12-19T19:00:00Z"));
  await screen.findByText(/Offer the check/);

  fails = true;
  await client.invalidateQueries({ queryKey: ["golden-hour"] });

  expect(await screen.findByText("Couldn’t load dining experiences.")).toBeVisible();
  expect(screen.getByRole("button", { name: /Confirm departure/ })).toBeVisible();
});

it("keeps the party size picker while another size loads, and when it fails (#14700)", async () => {
  live = { commitments: [], openings: [OPENING], history: [] };
  renderPanel(noRetry());
  fireEvent.click(await screen.findByText(/Hidden Opportunities/));
  const picker = screen.getByRole("combobox", { name: "Party size" });

  fails = true;
  fireEvent.click(picker);
  fireEvent.click(screen.getByRole("option", { name: "4" }));

  expect(picker).toBeInTheDocument();
  // Two guests at $50 until the answer for four is in: never one size's tables at another's price.
  expect(screen.getByText(/Omakase · \$100\.00/)).toBeInTheDocument();
  expect(await screen.findByText("Couldn’t load dining experiences.")).toBeInTheDocument();
  expect(picker).toBeInTheDocument();
  expect(screen.queryByText(/Omakase/)).toBeNull();
});

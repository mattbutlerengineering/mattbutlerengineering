import { it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Venue } from "@mbe/types";
import { GoldenHour } from "./golden-hour.js";

const update = vi.fn().mockResolvedValue({ id: "booked", status: "COMPLETED" });
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({
    reservations: { update },
    availability: {
      goldenHour: async () => ({
        commitments: [
          {
            id: "booked",
            name: "Show",
            table: "Window",
            end: "2026-12-19T19:15:00Z",
            seated: true,
          },
        ],
      }),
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

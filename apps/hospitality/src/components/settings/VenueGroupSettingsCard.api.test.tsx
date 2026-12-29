/** The card on its real query hooks, over an API that lists groups as the service does (#14856). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { CreateVenueGroupRequest, UpdateVenueRequest, Venue, VenueGroup } from "@mbe/types";
import { useVenues } from "../../hooks/useVenues.js";
import { VenueGroupSettingsCard } from "./VenueGroupSettingsCard.js";

const server = vi.hoisted(() => ({
  venue: null as Venue | null,
  group: null as VenueGroup | null,
  failNextLink: false,
}));

const api = vi.hoisted(() => ({
  venues: {
    list: vi.fn(async () => ({ data: [server.venue] })),
    update: vi.fn(async (_id: string, data: UpdateVenueRequest) => {
      if (server.failNextLink) {
        server.failNextLink = false;
        throw new Error("offline");
      }
      server.venue = { ...server.venue!, venueGroupId: data.venueGroupId ?? null };
      return server.venue;
    }),
  },
  venueGroups: {
    // Only groups that hold one of the caller's venues.
    list: vi.fn(async () => ({ data: server.venue?.venueGroupId ? [server.group] : [] })),
    create: vi.fn(async (data: CreateVenueGroupRequest) => {
      server.group = {
        id: "g-1",
        name: data.name,
        slug: data.slug,
        settings: data.settings ?? null,
        createdAt: "2026-01-01T00:00:00Z",
      };
      return server.group;
    }),
  },
}));

vi.mock("../../hooks/useApiClient.js", () => ({ useApiClient: () => api }));
vi.mock("../../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({
    data: { viewerRole: "manager", viewerCanChangeOwners: true },
    isLoading: false,
    error: null,
  }),
}));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => {
    const venues = useVenues().data ?? [];
    return {
      venues,
      selectedVenue: venues[0] ?? null,
      selectedVenueId: venues[0]?.id ?? null,
      isMultiVenue: false,
    };
  },
}));

async function createGroup(user: ReturnType<typeof userEvent.setup>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <VenueGroupSettingsCard />
      </ToastProvider>
    </QueryClientProvider>
  );
  await user.click(await screen.findByTestId("venue-group-expand-button"));
  await user.type(screen.getByLabelText("Group name"), "Bistro Group");
  await user.click(screen.getByTestId("venue-group-create-button"));
}

beforeEach(() => {
  server.group = null;
  server.failNextLink = false;
  server.venue = {
    id: "v-1",
    venueGroupId: null,
    name: "Bistro North",
    slug: "bistro-north",
    ianaTimezone: "America/New_York",
    currencyCode: "USD",
    operatingHours: {},
    settings: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
});

describe("VenueGroupSettingsCard over the API", () => {
  it("lets the settings of a new group be saved once its venue is linked", async () => {
    await createGroup(userEvent.setup());

    await waitFor(() => expect(screen.getByTestId("venue-group-save-button")).toBeEnabled());
    expect(screen.getByTestId("venue-group-toggle-v-1")).toHaveTextContent("Unlink");
  });

  it("recovers from a failed link with the group's Link button", async () => {
    const user = userEvent.setup();
    server.failNextLink = true;
    await createGroup(user);

    const link = await screen.findByTestId("venue-group-toggle-v-1");
    await waitFor(() => expect(link).toBeEnabled());
    expect(screen.getByTestId("venue-group-save-button")).toBeDisabled();
    await user.click(link);

    await waitFor(() => expect(screen.getByTestId("venue-group-save-button")).toBeEnabled());
  });
});

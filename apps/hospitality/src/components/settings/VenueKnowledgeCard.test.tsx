import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { VenueKnowledgeEntry } from "@mbe/api-client";
import { localeRuntime } from "../../i18n/runtime.js";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { VenueKnowledgeCard } from "./VenueKnowledgeCard.js";

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
let mockVenueId = "venue-1";

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: mockVenueId }),
}));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({
    venueKnowledge: {
      list: mockList,
      create: mockCreate,
      update: mockUpdate,
      delete: mockDelete,
    },
  }),
}));

const ENTRY_PUBLIC: VenueKnowledgeEntry = {
  id: "vk_1",
  venueId: "venue-1",
  audience: "guest_public",
  category: "policy",
  title: "Patio dog policy",
  content: "Leashed dogs are welcome on the outdoor patio.",
  pinned: false,
  createdBySub: "user-1",
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
};

const ENTRY_STAFF: VenueKnowledgeEntry = {
  id: "vk_2",
  venueId: "venue-1",
  audience: "staff_only",
  category: "playbook",
  title: "Rain plan",
  content: "Move patio tables to the private room when rain starts.",
  pinned: true,
  createdBySub: "user-1",
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <VenueKnowledgeCard />
    </QueryClientProvider>
  );
}

describe("VenueKnowledgeCard (#12946)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVenueId = "venue-1";
  });

  it("does not carry a half-written entry into the venue switched to", async () => {
    mockList.mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => (
      <QueryClientProvider client={qc}>
        <VenueKnowledgeCard />
      </QueryClientProvider>
    );
    const { rerender } = render(tree());

    fireEvent.change(screen.getByLabelText("Entry title"), { target: { value: "Parking" } });
    fireEvent.change(screen.getByLabelText("Details"), {
      target: { value: "Free lot behind the building." },
    });

    mockVenueId = "venue-2";
    rerender(tree());

    expect(screen.getByLabelText("Entry title")).toHaveValue("");
    expect(screen.getByLabelText("Details")).toHaveValue("");
  });

  afterAll(async () => {
    await localeRuntime.i18n.changeLanguage("en-US");
  });

  it("says the entries could not be loaded instead of that there are none (#14509)", async () => {
    mockList.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([ENTRY_PUBLIC]);
    renderCard();
    expect(await screen.findByText("Couldn't load your venue knowledge")).toBeInTheDocument();
    expect(screen.queryByText("No venue knowledge entries yet.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Patio dog policy")).toBeInTheDocument();
  });

  it("lists entries with audience badges and supports create, pin, edit, and delete", async () => {
    mockList.mockResolvedValue([ENTRY_PUBLIC, ENTRY_STAFF]);
    mockCreate.mockResolvedValue({
      ...ENTRY_PUBLIC,
      id: "vk_3",
      title: "Corkage",
      content: "$35 per bottle.",
    });
    mockUpdate.mockResolvedValue({ ...ENTRY_PUBLIC, pinned: true });
    mockDelete.mockResolvedValue(undefined);

    renderCard();

    expect(await screen.findByText("Patio dog policy")).toBeInTheDocument();
    const list = screen.getByRole("list");
    expect(within(list).getByText("Guest-visible")).toBeInTheDocument();
    expect(within(list).getByText("Staff-only")).toBeInTheDocument();
    expect(within(list).getByText("Pinned")).toBeInTheDocument();

    // Create
    fireEvent.change(screen.getByLabelText(/entry title/i), {
      target: { value: "Corkage" },
    });
    fireEvent.change(screen.getByLabelText(/details/i), {
      target: { value: "$35 per bottle." },
    });
    fireEvent.click(screen.getByRole("button", { name: /add entry/i }));
    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith({
        venueId: "venue-1",
        title: "Corkage",
        content: "$35 per bottle.",
        category: "policy",
        audience: "staff_only",
        pinned: false,
      });
    });

    // Pin unpinned entry
    fireEvent.click(screen.getByRole("button", { name: /^pin$/i }));
    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("venue-1", "vk_1", { pinned: true });
    });

    // Edit first entry
    const editButtons = screen.getAllByRole("button", { name: /^edit$/i });
    fireEvent.click(editButtons[0]!);
    fireEvent.change(screen.getByLabelText(/edit title/i), {
      target: { value: "Patio pets" },
    });
    fireEvent.change(screen.getByLabelText(/edit details/i), {
      target: { value: "Leashed dogs welcome on patio only." },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("venue-1", "vk_1", {
        title: "Patio pets",
        content: "Leashed dogs welcome on patio only.",
        category: "policy",
        audience: "guest_public",
        pinned: false,
      });
    });

    // Delete first entry with confirmation
    const deleteButtons = screen.getAllByRole("button", { name: /^delete$/i });
    fireEvent.click(deleteButtons[0]!);
    const confirmButtons = screen.getAllByRole("button", { name: /^delete$/i });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);
    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith("venue-1", "vk_1");
    });
  });

  it("shows a pin failure next to the entry list, not inside the add-entry form", async () => {
    mockList.mockResolvedValue([ENTRY_PUBLIC, ENTRY_STAFF]);
    mockUpdate.mockRejectedValueOnce(new Error("network error"));

    renderCard();

    expect(await screen.findByText("Patio dog policy")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^pin$/i }));

    const alert = await screen.findByRole("alert");
    const addEntryTitleInput = screen.getByLabelText(/entry title/i);
    expect(
      alert.compareDocumentPosition(addEntryTitleInput) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("keeps the entry being edited when an earlier entry's save finishes", async () => {
    mockList.mockResolvedValue([ENTRY_PUBLIC, ENTRY_STAFF]);
    let finish = (_entry: VenueKnowledgeEntry) => {};
    mockUpdate.mockReturnValueOnce(
      new Promise<VenueKnowledgeEntry>((resolve) => {
        finish = resolve;
      })
    );
    renderCard();
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Edit details"), { target: { value: "Move inside." } });
    const reads = mockList.mock.calls.length;
    finish(ENTRY_PUBLIC);
    await waitFor(() => expect(mockList.mock.calls.length).toBeGreaterThan(reads));

    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(screen.getByLabelText("Edit details")).toHaveValue("Move inside.");
  });

  it("keeps what is typed in an entry while its save is running", async () => {
    mockList.mockResolvedValue([ENTRY_PUBLIC]);
    let finish = (_entry: VenueKnowledgeEntry) => {};
    mockUpdate.mockReturnValueOnce(
      new Promise<VenueKnowledgeEntry>((resolve) => {
        finish = resolve;
      })
    );
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText("Edit details"), { target: { value: "Dogs inside." } });
    const reads = mockList.mock.calls.length;
    finish(ENTRY_PUBLIC);
    await waitFor(() => expect(mockList.mock.calls.length).toBeGreaterThan(reads));

    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(screen.getByLabelText("Edit details")).toHaveValue("Dogs inside.");
  });

  it("keeps what is typed while a new entry is being added", async () => {
    mockList.mockResolvedValue([]);
    let finish = (_entry: VenueKnowledgeEntry) => {};
    mockCreate.mockReturnValueOnce(
      new Promise<VenueKnowledgeEntry>((resolve) => {
        finish = resolve;
      })
    );
    renderCard();
    fireEvent.change(screen.getByLabelText("Entry title"), { target: { value: "Parking" } });
    const details = screen.getAllByRole("textbox")[1]!;
    fireEvent.change(details, { target: { value: "Behind the building." } });
    fireEvent.click(screen.getByRole("button", { name: "Add entry" }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    fireEvent.change(details, { target: { value: "Behind the building, free after 6." } });
    finish(ENTRY_PUBLIC);

    await waitFor(() => expect(screen.getByRole("button", { name: "Add entry" })).toBeEnabled());
    expect(details).toHaveValue("Behind the building, free after 6.");
  });

  it("does not show the empty-entries message while entries are still loading", async () => {
    mockList.mockReturnValue(new Promise<VenueKnowledgeEntry[]>(() => undefined));

    renderCard();

    expect(screen.queryByText("No venue knowledge entries yet.")).toBeNull();
  });

  it.each([
    {
      tag: "es-MX" as const,
      catalog: esMX,
      title: "Base de conocimiento del local",
      guestBadge: "Visible para clientes",
    },
    {
      tag: "fr-CA" as const,
      catalog: frCA,
      title: "Base de connaissances de l’établissement",
      guestBadge: "Visible pour les clients",
    },
  ])("renders localized copy in $tag", async ({ tag, catalog, title, guestBadge }) => {
    localeRuntime.i18n.addResourceBundle(tag, "translation", catalog, true, true);
    await localeRuntime.i18n.changeLanguage(tag);
    mockList.mockResolvedValue([ENTRY_PUBLIC]);

    renderCard();

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(await screen.findByText(guestBadge)).toBeInTheDocument();
  });
});

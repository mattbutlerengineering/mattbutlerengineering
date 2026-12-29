import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EventProposalSummary, EventRequestSummary } from "@mbe/types/schemas";

const useTables = vi.hoisted(() => vi.fn());
const useFloorPlans = vi.hoisted(() => vi.fn());
const saveProposal = vi.hoisted(() => vi.fn());
const sendProposal = vi.hoisted(() => vi.fn());

vi.mock("../../hooks/useTables.js", () => ({ useTables }));
vi.mock("../../hooks/useFloorPlans.js", () => ({ useFloorPlans }));
vi.mock("../../hooks/useEventRequests.js", () => ({
  useSaveEventProposal: () => ({ mutateAsync: saveProposal, isPending: false }),
  useSendEventProposal: () => ({ mutateAsync: sendProposal, isPending: false }),
}));
vi.mock("../floor-plan/index.js", () => ({
  // As the real canvas: a tap on the selected table reports null.
  FloorPlanCanvas: ({
    tables: drawn,
    selectedTableId,
    selectedTableIds,
    onTableSelect,
  }: {
    tables: { id: string }[];
    selectedTableId: string | null;
    selectedTableIds?: ReadonlySet<string>;
    onTableSelect: (id: string | null) => void;
  }) =>
    drawn.map(({ id }) => (
      <button
        key={id}
        type="button"
        aria-pressed={id === selectedTableId || Boolean(selectedTableIds?.has(id))}
        onClick={() => onTableSelect(id === selectedTableId ? null : id)}
      >
        {id.replace("t", "canvas-table-")}
      </button>
    )),
}));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue: { ianaTimezone: "UTC", currencyCode: "USD" } }),
}));

import { ProposalBuilder } from "./ProposalBuilder.js";

const request = { id: "evr-1", partySize: 20, guestName: "Ada" } as EventRequestSummary;
const tables = [
  { id: "t1", name: "Table 1", capacity: 8, isActive: true, floorPlanId: "fp1" },
  { id: "t2", name: "Table 2", capacity: 8, isActive: true, floorPlanId: "fp1" },
  { id: "t3", name: "Table 3", capacity: 6, isActive: true, floorPlanId: "fp1" },
];
const proposal = { id: "evp-1", requestId: "evr-1", status: "DRAFT" };

function renderBuilder() {
  return render(<ProposalBuilder request={request} venueId="v1" />);
}

describe("ProposalBuilder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useTables.mockReturnValue({ data: tables, isLoading: false });
    useFloorPlans.mockReturnValue({ data: [{ id: "fp1", isActive: true, layoutJson: {} }] });
    saveProposal.mockResolvedValue(proposal);
    sendProposal.mockResolvedValue({
      proposal: { ...proposal, status: "SENT" },
      link: "https://x.test/p/secret-token",
    });
  });

  it("updates the seat count live as tables are added and removed, by keyboard", async () => {
    const user = userEvent.setup();
    renderBuilder();
    expect(screen.getByText("0 seats for a party of 20")).toBeInTheDocument();

    const t1 = screen.getByRole("button", { name: /Table 1/ });
    t1.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText("8 seats for a party of 20")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Table 2/ }));
    expect(screen.getByText("16 seats for a party of 20")).toBeInTheDocument();

    await user.click(t1);
    expect(screen.getByText("8 seats for a party of 20")).toBeInTheDocument();
  });

  it("counts the most each table takes, so a party that fits gets no warning (#14538)", async () => {
    useTables.mockReturnValue({
      data: tables.map((table) => ({ ...table, maxCovers: 10 })),
      isLoading: false,
    });
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: "Table 1 · 10 seats" }));
    await user.click(screen.getByRole("button", { name: "Table 2 · 10 seats" }));

    expect(screen.getByText("20 seats for a party of 20")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("toggles a table when it is picked on the floor plan", async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: "canvas-table-3" }));
    expect(screen.getByText("6 seats for a party of 20")).toBeInTheDocument();
  });

  it("unpicks a table tapped again on the floor plan, which marks every picked table (#14852)", async () => {
    const user = userEvent.setup();
    renderBuilder();
    const onPlan = (n: number) => screen.getByRole("button", { name: `canvas-table-${n}` });
    await user.click(onPlan(1));
    await user.click(onPlan(3));
    expect(onPlan(1)).toHaveAttribute("aria-pressed", "true");
    expect(onPlan(3)).toHaveAttribute("aria-pressed", "true");

    await user.click(onPlan(3));
    expect(screen.getByText("8 seats for a party of 20")).toBeInTheDocument();
    expect(onPlan(3)).toHaveAttribute("aria-pressed", "false");
  });

  it("draws only the tables of the floor plan on screen (#14852)", () => {
    useTables.mockReturnValue({
      data: [...tables, { ...tables[0], id: "t9", name: "Patio 9", floorPlanId: "fp2" }],
      isLoading: false,
    });
    renderBuilder();
    expect(screen.queryByRole("button", { name: "canvas-table-9" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Patio 9/ })).toBeInTheDocument();
  });

  it("warns when seats fall short of the party but still allows sending", async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(/fewer seats than the party/i);
    expect(screen.getByRole("button", { name: "Send proposal" })).toBeEnabled();
  });

  it("treats a comma as the decimal mark", async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.type(screen.getByLabelText("Price per guest"), "95,50");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(saveProposal).toHaveBeenCalledWith(
        expect.objectContaining({ body: expect.objectContaining({ pricePerHeadCents: 9550 }) })
      )
    );
  });

  it("sends a deposit typed with a thousands separator at its full value", async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.type(screen.getByLabelText("Minimum spend"), "5,000");
    await user.clear(screen.getByLabelText("Deposit"));
    await user.type(screen.getByLabelText("Deposit"), "1,500");
    await user.click(screen.getByRole("button", { name: "Send proposal" }));
    await waitFor(() =>
      expect(saveProposal).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ minimumSpendCents: 500_000, depositCents: 150_000 }),
        })
      )
    );
  });

  it("marks an amount it cannot read and saves nothing", async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.clear(screen.getByLabelText("Deposit"));
    await user.type(screen.getByLabelText("Deposit"), "$500");
    await user.click(screen.getByRole("button", { name: "Send proposal" }));

    expect(screen.getByLabelText("Deposit")).toBeInvalid();
    expect(screen.getByLabelText("Price per guest")).toBeValid();
    expect(
      screen.getAllByRole("alert").some((a) => a.textContent.includes("Enter a valid amount."))
    ).toBe(true);
    expect(saveProposal).not.toHaveBeenCalled();
    expect(sendProposal).not.toHaveBeenCalled();
  });

  it("drops the sent link once a revision has revoked it", async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: "Send proposal" }));
    expect(await screen.findByDisplayValue("https://x.test/p/secret-token")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Price per guest"), "90");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    expect(await screen.findByText("Draft saved.")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("https://x.test/p/secret-token")).not.toBeInTheDocument();
  });

  it.each([
    ["Price per guest", "95"],
    ["Minimum spend", "900"],
    ["Deposit", "50"],
    ["Start time", "18:00"],
    ["End time", "21:00"],
  ])("drops the sent link once %s no longer matches it", async (field, value) => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: "Send proposal" }));
    expect(await screen.findByDisplayValue("https://x.test/p/secret-token")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(field), { target: { value } });

    expect(screen.queryByDisplayValue("https://x.test/p/secret-token")).not.toBeInTheDocument();
    expect(screen.queryByText("Draft saved.")).not.toBeInTheDocument();
  });

  it.each(["Send proposal", "Save draft"])(
    "keeps the terms and tables as they are while %s is under way (#14519)",
    async (action) => {
      const user = userEvent.setup();
      let finishSave!: (value: unknown) => void;
      saveProposal.mockImplementationOnce(() => new Promise((resolve) => (finishSave = resolve)));
      renderBuilder();
      await user.click(screen.getByRole("button", { name: /Table 1/ }));
      await user.click(screen.getByRole("button", { name: action }));

      const fields = ["Price per guest", "Minimum spend", "Deposit", "Start time", "End time"];
      for (const field of fields) expect(screen.getByLabelText(field)).toBeDisabled();
      expect(screen.getByRole("button", { name: /Table 2/ })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "canvas-table-3" }));
      expect(screen.getByText("8 seats for a party of 20")).toBeInTheDocument();

      act(() => finishSave(proposal));
      await waitFor(() => expect(screen.getByLabelText("Price per guest")).toBeEnabled());
    }
  );

  it("reports the save, which revokes any earlier link, even when sending then fails", async () => {
    const user = userEvent.setup();
    const onProposalSaved = vi.fn();
    sendProposal.mockRejectedValueOnce(new Error("offline"));
    render(<ProposalBuilder request={request} venueId="v1" onProposalSaved={onProposalSaved} />);
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: "Send proposal" }));

    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
    expect(onProposalSaved).toHaveBeenCalledWith("evp-1");
  });

  it("drops prefilled tables that are no longer active and does not submit them", async () => {
    const user = userEvent.setup();
    render(
      <ProposalBuilder
        request={request}
        venueId="v1"
        initialProposal={{ ...proposal, tableIds: ["t1", "gone"] } as never}
      />
    );
    expect(screen.getByText("8 seats for a party of 20")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(saveProposal).toHaveBeenCalled());
    expect(saveProposal.mock.calls[0]![0].body.tableIds).toEqual(["t1"]);
  });

  it("keeps the prefill while tables are still loading", async () => {
    useTables.mockReturnValue({ data: undefined, isLoading: true });
    const user = userEvent.setup();
    render(
      <ProposalBuilder
        request={request}
        venueId="v1"
        initialProposal={{ ...proposal, tableIds: ["t1"] } as never}
      />
    );
    expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(saveProposal).toHaveBeenCalled());
    expect(saveProposal.mock.calls[0]![0].body.tableIds).toEqual(["t1"]);
  });

  it("will not save an empty arrangement", () => {
    renderBuilder();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send proposal" })).toBeDisabled();
  });

  it("saves the arrangement and terms in integer cents", async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: /Table 2/ }));
    await user.type(screen.getByLabelText("Price per guest"), "95.50");
    await user.type(screen.getByLabelText("Deposit"), "500");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() =>
      expect(saveProposal).toHaveBeenCalledWith({
        venueId: "v1",
        requestId: "evr-1",
        body: { tableIds: ["t1", "t2"], pricePerHeadCents: 9550, depositCents: 50000 },
      })
    );
  });

  it("saves then sends, and shows the link once", async () => {
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.type(screen.getByLabelText("Price per guest"), "90");
    await user.click(screen.getByRole("button", { name: "Send proposal" }));

    await waitFor(() =>
      expect(sendProposal).toHaveBeenCalledWith({
        venueId: "v1",
        requestId: "evr-1",
        proposalId: "evp-1",
      })
    );
    expect(await screen.findByDisplayValue("https://x.test/p/secret-token")).toBeInTheDocument();
  });

  it.each([
    [true, /emailed the guest this link/i],
    [false, /the email did not go out/i],
  ])("says what happened to the guest email when emailSent is %s", async (emailSent, message) => {
    sendProposal.mockResolvedValueOnce({
      proposal: { ...proposal, status: "SENT" },
      link: "https://x.test/p/secret-token",
      emailSent,
    });
    const user = userEvent.setup();
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: "Send proposal" }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByDisplayValue("https://x.test/p/secret-token")).toBeInTheDocument();
  });

  it("keeps the saved tables picked and offers a retry when the tables fail to load (#14665)", async () => {
    const saved = { ...proposal, tableIds: ["t1", "t2"], depositCents: 0 } as EventProposalSummary;
    const refetch = vi.fn();
    useTables.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch,
    });
    render(<ProposalBuilder request={request} venueId="v1" initialProposal={saved} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load tables");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(saveProposal).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ tableIds: ["t1", "t2"] }),
        })
      )
    );
  });

  it("shows an error and sends nothing when the save fails", async () => {
    const user = userEvent.setup();
    saveProposal.mockRejectedValueOnce(new Error("422"));
    renderBuilder();
    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: "Send proposal" }));

    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
    expect(sendProposal).not.toHaveBeenCalled();
  });

  it("prefills startTime/endTime from the request and submits them in the proposal body", async () => {
    const user = userEvent.setup();
    render(
      <ProposalBuilder
        request={{ ...request, startTime: "18:00", endTime: "22:00" }}
        venueId="v1"
      />
    );

    expect(screen.getByLabelText("Start time")).toHaveValue("18:00");
    expect(screen.getByLabelText("End time")).toHaveValue("22:00");

    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() =>
      expect(saveProposal).toHaveBeenCalledWith({
        venueId: "v1",
        requestId: "evr-1",
        body: expect.objectContaining({
          tableIds: ["t1"],
          startTime: "18:00",
          endTime: "22:00",
        }),
      })
    );
  });

  it("does not borrow the request's end time for a proposal saved without one", async () => {
    const user = userEvent.setup();
    render(
      <ProposalBuilder
        request={{ ...request, startTime: "18:00", endTime: "21:00" }}
        venueId="v1"
        initialProposal={
          { ...proposal, tableIds: ["t1"], startTime: "12:00", endTime: null } as never
        }
      />
    );

    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(saveProposal).toHaveBeenCalled());
    const [{ body }] = saveProposal.mock.calls[0]!;
    expect(body.startTime).toBe("12:00");
    expect(body).not.toHaveProperty("endTime");
  });

  it("blocks saving when endTime is not after startTime", async () => {
    const user = userEvent.setup();
    render(
      <ProposalBuilder
        request={{ ...request, startTime: "21:00", endTime: "19:00" }}
        venueId="v1"
      />
    );

    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    expect(saveProposal).not.toHaveBeenCalled();
    expect(
      screen
        .getAllByRole("alert")
        .some((el) => /End time must be after start time/i.test(el.textContent ?? ""))
    ).toBe(true);
  });

  it("saves an event that ends after midnight (#14423)", async () => {
    const user = userEvent.setup();
    render(
      <ProposalBuilder
        request={{ ...request, startTime: "19:00", endTime: "01:00" }}
        venueId="v1"
      />
    );

    await user.click(screen.getByRole("button", { name: /Table 1/ }));
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() =>
      expect(saveProposal).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ startTime: "19:00", endTime: "01:00" }),
        })
      )
    );
  });

  it("ignores synchronous double-taps across Save draft and Send proposal and allows retry after failure", async () => {
    let rejectSave!: (reason?: unknown) => void;
    const firstSave = new Promise<never>((_, reject) => {
      rejectSave = reject;
    });
    saveProposal.mockImplementationOnce(() => firstSave).mockResolvedValueOnce({ id: "evp-1" });
    renderBuilder();

    fireEvent.click(screen.getByRole("button", { name: /Table 1/ }));
    const sendBtn = screen.getByRole("button", { name: "Send proposal" });
    const saveBtn = screen.getByRole("button", { name: "Save draft" });
    act(() => {
      sendBtn.click();
      saveBtn.click();
    });

    expect(saveProposal).toHaveBeenCalledTimes(1);

    // Rejected late on purpose: the seat warning is already an alert, so waiting for
    // "an alert" passed before the save failed and clicked a disabled button (#13911).
    setTimeout(() => rejectSave(new Error("500")), 50);
    await waitFor(() => expect((sendBtn as HTMLButtonElement).disabled).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: "Send proposal" }));
    await waitFor(() => expect(saveProposal).toHaveBeenCalledTimes(2));
    expect(sendProposal).toHaveBeenCalledTimes(1);
  });
});

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState, FloorPlanSection, Table } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { CloseDialog } from "./CloseDialog.js";
import { chooseWhat, openWhat } from "./close-dialog-test-helpers.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";
import { apiWrapper, fakeApi, resetFakeApi } from "./closure-api-test-helpers.js";

const DATE = "2026-12-24";
const section = (id: string, name: string) => ({ id, name }) as FloorPlanSection;
const table = (id: string, sectionId: string | null) => ({ id, sectionId }) as Table;

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
let queries = client();

/** Waits for every read to answer, and for the screen to take the answers. */
async function settle() {
  await waitFor(() => expect(queries.isFetching()).toBe(0));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
}

function renderDialog(extra: Partial<React.ComponentProps<typeof CloseDialog>> = {}) {
  const state: AvailabilityConfigState = { config: fixtureConfig(), version: 7, source: "rows" };
  return render(
    <MemoryRouter>
      <ToastProvider>
        <main>
          <CloseDialog
            venueId="venue-1"
            state={state}
            timezone="America/Los_Angeles"
            today="2026-12-01"
            initialDate={DATE}
            onClose={vi.fn()}
            {...extra}
          />
        </main>
      </ToastProvider>
    </MemoryRouter>,
    { wrapper: apiWrapper(queries) }
  );
}

describe("CloseDialog: One section (ADR-032)", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetFakeApi();
    queries = client();
    fakeApi.floorPlanSections.list.mockResolvedValue([
      section("sec-bar", "Bar"),
      section("sec-main", "Main Dining"),
    ]);
    fakeApi.tables.list.mockResolvedValue({
      data: [table("t1", "sec-bar"), table("t2", "sec-bar"), table("t3", "sec-main")],
    });
  });

  it("closes one named section: a tables closure that names it and carries its tables", async () => {
    fakeApi.availability.createClosure.mockResolvedValue({
      ruleId: "rule",
      version: 8,
      changeId: "c",
      outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
    });
    renderDialog();
    await settle();
    const dialog = screen.getByRole("dialog");

    chooseWhat("One section");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Section" }));
    fireEvent.click(screen.getByRole("option", { name: "Bar" }));
    const primary = within(dialog).getByRole("button", { name: "Close Bar on Thu, Dec 24" });
    await waitFor(() => expect(primary).toBeEnabled());
    fireEvent.click(primary);

    await waitFor(() => expect(fakeApi.availability.createClosure).toHaveBeenCalled());
    const [, body] = fakeApi.availability.createClosure.mock.calls[0]!;
    expect(body.rule).toMatchObject({
      kind: "closure",
      targetKind: "tables",
      sectionId: "sec-bar",
      tableIds: ["t1", "t2"],
      startsOn: DATE,
      endsOn: DATE,
    });
    expect(await screen.findByText("Bar closed on Thu, Dec 24")).toBeInTheDocument();
  });

  it("reads every active table of the venue, not the first page", async () => {
    renderDialog();
    await waitFor(() =>
      expect(fakeApi.tables.list).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-1", activeOnly: true, limit: 100 })
      )
    );
  });

  it("starts on the section it is opened for", async () => {
    renderDialog({ initialSectionId: "sec-main" });
    await settle();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("One section: Main Dining")).toBeInTheDocument();
    openWhat();
    expect(within(dialog).getByRole("radio", { name: "One section" })).toBeChecked();
    expect(within(dialog).getByRole("combobox", { name: "Section" })).toHaveTextContent(
      "Main Dining"
    );
  });

  it("opens with no preselection for a section the venue does not have", async () => {
    renderDialog({ initialSectionId: "gone" });
    await settle();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Whole venue")).toBeInTheDocument();
    openWhat();
    expect(within(dialog).getByRole("radio", { name: "Whole venue" })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: "One section" })).not.toBeChecked();
  });

  it("leaves One section out, not disabled, while the venue has no sections (#8689)", async () => {
    fakeApi.floorPlanSections.list.mockResolvedValue([]);
    renderDialog();
    await settle();
    const dialog = screen.getByRole("dialog");
    openWhat();
    expect(within(dialog).queryByRole("radio", { name: /^One section/ })).toBeNull();
    expect(within(dialog).queryByRole("link", { name: "Open Floor Plan" })).toBeNull();
    expect(within(dialog).getByRole("radio", { name: "Whole venue" })).toBeEnabled();
  });

  it("leaves One section out when the sections could not load; the other choices stay", async () => {
    fakeApi.floorPlanSections.list.mockRejectedValue(new Error("down"));
    renderDialog();
    await settle();
    const dialog = screen.getByRole("dialog");
    openWhat();
    expect(within(dialog).queryByRole("radio", { name: /^One section/ })).toBeNull();
    expect(within(dialog).getByRole("radio", { name: "Whole venue" })).toBeEnabled();
  });
});

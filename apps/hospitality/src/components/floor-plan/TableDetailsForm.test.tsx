import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Table, UpdateTableRequest } from "@mbe/types";
import { TableDetailsForm } from "./TableDetailsForm.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";

const venueState = vi.hoisted(() => ({
  venue: null as { ianaTimezone: string; currencyCode: string } | null,
}));

vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => (venueState.venue ? { selectedVenue: venueState.venue } : null),
}));

vi.mock("./TableDetailsForm.module.css", () => ({
  default: {
    form: "form",
    row: "row",
    pricingRow: "pricingRow",
    errorBanner: "errorBanner",
    readOnlyField: "readOnlyField",
    detailLabel: "detailLabel",
    detailValueMono: "detailValueMono",
    actions: "actions",
    saveButton: "saveButton",
    deleteButton: "deleteButton",
  },
}));

const TABLE: Table = {
  id: "table-a",
  name: "Table A",
  tableNumber: "A1",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
  location: "Window",
  isActive: true,
  priority: 0,
  status: "AVAILABLE",
  venueId: "venue-1",
  floorPlanId: "fp-1",
  shapeMetadata: { x: 100, y: 200, width: 80, height: 60, shape: "rectangle" },
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

const onSave = vi.fn<(tableId: string, changes: UpdateTableRequest) => Promise<void>>();
const onDelete = vi.fn();
const onDirtyChange = vi.fn();

const SECTIONS = [
  { id: "section-main", name: "Main Dining" },
  { id: "section-bar", name: "Bar" },
];

function renderForm(table: Table = TABLE, sections?: readonly { id: string; name: string }[]) {
  return render(
    <TableDetailsForm
      table={table}
      sections={sections}
      onSave={onSave}
      onDelete={onDelete}
      onDirtyChange={onDirtyChange}
    />
  );
}

/**
 * The validation message a field is actually associated with, read through its
 * own `aria-describedby`. A bare `getByText` is not usable here: Rialto's
 * built `Input` echoes its hint into a visually-hidden live region, so the
 * message legitimately appears twice in the DOM.
 */
function fieldError(label: string): string | null | undefined {
  const input = screen.getByLabelText(label);
  expect(input).toHaveAttribute("aria-invalid", "true");
  const describedBy = input.getAttribute("aria-describedby");
  return describedBy ? document.getElementById(describedBy)?.textContent : null;
}

beforeEach(() => {
  venueState.venue = null;
  vi.clearAllMocks();
  onSave.mockResolvedValue(undefined);
});

describe("TableDetailsForm", () => {
  describe("seeding", () => {
    it("seeds every editable field from the selected table", () => {
      renderForm();

      expect(screen.getByLabelText("Name")).toHaveValue("Table A");
      expect(screen.getByLabelText("Table Number")).toHaveValue("A1");
      expect(screen.getByLabelText("Capacity")).toHaveValue(4);
      expect(screen.getByLabelText("Min Covers")).toHaveValue(1);
      expect(screen.getByLabelText("Max Covers")).toHaveValue(4);
      expect(screen.getByLabelText("Location")).toHaveValue("Window");
      expect(screen.getByRole("checkbox", { name: /active/i })).toBeChecked();
    });

    it("leaves optional fields blank rather than showing 'null'", () => {
      renderForm({ ...TABLE, tableNumber: null, location: null });

      expect(screen.getByLabelText("Table Number")).toHaveValue("");
      expect(screen.getByLabelText("Location")).toHaveValue("");
    });

    // Shape and size are set when the table is created and are edited on the
    // canvas by dragging, not here; position is autosaved by the page.
    it("shows the position as read-only text, not an input", () => {
      renderForm();

      expect(screen.getByText("x: 100, y: 200")).toBeDefined();
      expect(screen.queryByLabelText("Position")).toBeNull();
    });
  });

  describe("saving", () => {
    it("disables Save until something actually changes", async () => {
      const user = userEvent.setup();
      renderForm();

      const save = screen.getByRole("button", { name: "Save Table" });
      expect(save).toBeDisabled();

      await user.type(screen.getByLabelText("Name"), "!");
      expect(save).toBeEnabled();
    });

    it("stays disabled when an edit is reverted by hand", async () => {
      const user = userEvent.setup();
      renderForm();

      const name = screen.getByLabelText("Name");
      await user.type(name, "!");
      await user.type(name, "{backspace}");

      expect(screen.getByRole("button", { name: "Save Table" })).toBeDisabled();
    });

    describe("when the table changes while it is open", () => {
      const nameField = () => screen.getByLabelText("Name") as HTMLInputElement;
      const formFor = (table: Table) => (
        <TableDetailsForm table={table} onSave={onSave} onDelete={onDelete} />
      );

      it("shows the new values when nothing is edited", () => {
        const { rerender } = render(formFor(TABLE));
        rerender(formFor({ ...TABLE, name: "Patio 9", isActive: false }));
        expect(nameField().value).toBe("Patio 9");
        expect(
          (screen.getByRole("checkbox", { name: /active/i }) as HTMLInputElement).checked
        ).toBe(false);
      });

      it("keeps what is being typed, and sends only that", async () => {
        onSave.mockResolvedValue(undefined);
        const user = userEvent.setup();
        const { rerender } = render(formFor(TABLE));
        await user.clear(nameField());
        await user.type(nameField(), "Mine");
        rerender(formFor({ ...TABLE, capacity: 8 }));
        expect(nameField().value).toBe("Mine");
        await user.click(screen.getByRole("button", { name: "Save Table" }));
        await waitFor(() => expect(onSave).toHaveBeenCalledWith("table-a", { name: "Mine" }));
      });

      it("keeps a saved edit when an older row lands during the save", async () => {
        let finish = () => {};
        onSave.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
        const user = userEvent.setup();
        const { rerender } = render(formFor(TABLE));
        await user.clear(nameField());
        await user.type(nameField(), "Mine");
        await user.click(screen.getByRole("button", { name: "Save Table" }));
        await waitFor(() => expect(onSave).toHaveBeenCalled());
        rerender(formFor({ ...TABLE, capacity: 8 }));
        await act(async () => finish());
        expect(nameField().value).toBe("Mine");
        rerender(formFor({ ...TABLE, name: "Mine", capacity: 8 }));
        expect(screen.getByLabelText("Capacity")).toHaveValue(8);
      });

      it("shows a colleague's change that lands during the save together with it", async () => {
        let finish = () => {};
        onSave.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
        const user = userEvent.setup();
        const { rerender } = render(formFor(TABLE));
        await user.clear(nameField());
        await user.type(nameField(), "Mine");
        await user.click(screen.getByRole("button", { name: "Save Table" }));
        await waitFor(() => expect(onSave).toHaveBeenCalled());
        rerender(formFor({ ...TABLE, name: "Mine", capacity: 8 }));
        await act(async () => finish());
        expect(nameField().value).toBe("Mine");
        expect(screen.getByLabelText("Capacity")).toHaveValue(8);
      });

      it("keeps the first of two quick saves before the table is read again", async () => {
        onSave.mockResolvedValue(undefined);
        const user = userEvent.setup();
        render(formFor(TABLE));
        await user.clear(nameField());
        await user.type(nameField(), "Mine");
        await user.click(screen.getByRole("button", { name: "Save Table" }));
        await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
        const capacity = screen.getByLabelText("Capacity");
        await waitFor(() => expect(capacity).toBeEnabled());
        await user.clear(capacity);
        await user.type(capacity, "6");
        await user.click(screen.getByRole("button", { name: "Save Table" }));
        await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(capacity).toBeEnabled());
        expect(nameField().value).toBe("Mine");
        expect(capacity).toHaveValue(6);
      });

      it("keeps a saved edit on screen until the table is read again", async () => {
        onSave.mockResolvedValue(undefined);
        const user = userEvent.setup();
        const { rerender } = render(formFor(TABLE));
        await user.clear(nameField());
        await user.type(nameField(), "Mine");
        await user.click(screen.getByRole("button", { name: "Save Table" }));
        await waitFor(() => expect(onSave).toHaveBeenCalled());
        rerender(formFor({ ...TABLE }));
        expect(nameField().value).toBe("Mine");
        rerender(formFor({ ...TABLE, name: "Mine", capacity: 8 }));
        expect(nameField().value).toBe("Mine");
        expect(screen.getByLabelText("Capacity")).toHaveValue(8);
      });
    });

    it("submits only the fields that changed", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.clear(screen.getByLabelText("Name"));
      await user.type(screen.getByLabelText("Name"), "Booth 1");
      await user.clear(screen.getByLabelText("Capacity"));
      await user.type(screen.getByLabelText("Capacity"), "6");
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith("table-a", { name: "Booth 1", capacity: 6 });
      });
    });

    it("submits the new fields the API gained for this form", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.clear(screen.getByLabelText("Table Number"));
      await user.type(screen.getByLabelText("Table Number"), "42");
      await user.clear(screen.getByLabelText("Max Covers"));
      await user.type(screen.getByLabelText("Max Covers"), "8");
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith("table-a", { tableNumber: "42", maxCovers: 8 });
      });
    });

    it("submits an isActive toggle on its own", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.click(screen.getByRole("checkbox", { name: /active/i }));
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith("table-a", { isActive: false });
      });
    });

    it("submits the seat tags the owner ticks (#12501)", async () => {
      const user = userEvent.setup();
      renderForm({ ...TABLE, features: ["window"] });

      expect(screen.getByRole("checkbox", { name: "Window" })).toBeChecked();
      await user.click(screen.getByRole("checkbox", { name: "Booth" }));
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith("table-a", { features: ["window", "booth"] });
      });
    });

    it("offers no upgrade fee in a currency we do not charge, and leaves a stored one (#15104)", async () => {
      const user = userEvent.setup();
      venueState.venue = { ianaTimezone: "Asia/Kuwait", currencyCode: "KWD" };
      renderForm({ ...TABLE, upgradeFeeCents: 2500 });

      expect(screen.queryByLabelText(/upgrade fee/i)).not.toBeInTheDocument();
      expect(screen.getByText(/upgrade fees aren't available in KWD yet/i)).toBeInTheDocument();

      await user.clear(screen.getByLabelText("Capacity"));
      await user.type(screen.getByLabelText("Capacity"), "6");
      await user.click(screen.getByRole("button", { name: "Save Table" }));
      await waitFor(() => expect(onSave).toHaveBeenCalled());
      expect(onSave.mock.calls[0]![1]).not.toHaveProperty("upgradeFeeCents");
    });

    it("seeds, updates, and clears upgrade fee and minimum spend in venue currency (#12876)", async () => {
      const user = userEvent.setup();
      renderForm({ ...TABLE, upgradeFeeCents: 2500, minimumSpendCents: 15000 });

      const upgradeInput = screen.getByLabelText("Upgrade Fee (USD)");
      const minSpendInput = screen.getByLabelText("Minimum Spend (USD)");
      expect(upgradeInput).toHaveValue(25);
      expect(minSpendInput).toHaveValue(150);

      await user.clear(upgradeInput);
      await user.type(upgradeInput, "30.50");
      await user.clear(minSpendInput);
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith("table-a", {
          upgradeFeeCents: 3050,
          minimumSpendCents: null,
        });
      });
    });

    it("rejects negative upgrade fee values (#12876)", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(screen.getByLabelText("Upgrade Fee (USD)"), "-10");
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() =>
        expect(fieldError("Upgrade Fee (USD)")).toBe(
          "Enter a valid non-negative amount (up to 2 decimal places)."
        )
      );
      expect(onSave).not.toHaveBeenCalled();
    });

    it("re-baselines after a successful save so Save goes quiet again", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(screen.getByLabelText("Name"), "!");
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Save Table" })).toBeDisabled();
      });
    });

    it("ignores duplicate submissions while saving table details is in flight and allows retry after failure", async () => {
      let rejectFirst!: (reason?: unknown) => void;
      const firstAttempt = new Promise<void>((_, reject) => {
        rejectFirst = reject;
      });
      onSave.mockImplementationOnce(() => firstAttempt).mockResolvedValueOnce(undefined);
      renderForm();

      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Table A2" } });
      const button = screen.getByRole("button", { name: "Save Table" });
      fireEvent.click(button);
      fireEvent.click(button);

      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      await Promise.resolve();
      expect(onSave).toHaveBeenCalledTimes(1);

      rejectFirst(new Error("Network error"));
      await screen.findByText(ERROR_COPY.unknown.detail);

      fireEvent.click(screen.getByRole("button", { name: "Save Table" }));
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    });
  });

  describe("validation", () => {
    it("refuses to save a cleared name", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.clear(screen.getByLabelText("Name"));
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => expect(fieldError("Name")).toBe("Table name is required."));
      expect(onSave).not.toHaveBeenCalled();
    });

    it("refuses a min covers above max covers", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.clear(screen.getByLabelText("Min Covers"));
      await user.type(screen.getByLabelText("Min Covers"), "9");
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() =>
        expect(fieldError("Min Covers")).toBe("Min covers cannot exceed max covers.")
      );
      // The cross-check is symmetric, so the conflicting sibling field is
      // flagged too, even though the operator only edited Min Covers.
      expect(fieldError("Max Covers")).toBe("Max covers cannot be less than min covers.");
      expect(onSave).not.toHaveBeenCalled();
    });

    it("refuses a max covers below min covers", async () => {
      const user = userEvent.setup();
      renderForm({ ...TABLE, minCovers: 2, maxCovers: 4 });

      await user.clear(screen.getByLabelText("Max Covers"));
      await user.type(screen.getByLabelText("Max Covers"), "1");
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() =>
        expect(fieldError("Max Covers")).toBe("Max covers cannot be less than min covers.")
      );
      // Same symmetric cross-check: the untouched Min Covers also conflicts
      // with the new Max Covers value, so it is flagged alongside it.
      expect(fieldError("Min Covers")).toBe("Min covers cannot exceed max covers.");
      expect(onSave).not.toHaveBeenCalled();
    });

    it("refuses a capacity below 1", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.clear(screen.getByLabelText("Capacity"));
      await user.type(screen.getByLabelText("Capacity"), "0");
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => expect(fieldError("Capacity")).toBe("Capacity must be at least 1."));
      expect(onSave).not.toHaveBeenCalled();
    });
  });

  describe("failure handling", () => {
    it("surfaces the failure and keeps the operator's edit", async () => {
      const user = userEvent.setup();
      onSave.mockRejectedValueOnce(
        new Error("PATCH /api/v1/tables/t1 failed: 500 Internal Server Error")
      );
      renderForm();

      await user.clear(screen.getByLabelText("Name"));
      await user.type(screen.getByLabelText("Name"), "Booth 1");
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      expect((await screen.findByRole("alert")).textContent).toBe(ERROR_COPY.unknown.detail);
      expect(screen.queryByText(/PATCH .* failed/i)).toBeNull();
      expect(screen.getByLabelText("Name")).toHaveValue("Booth 1");
      expect(screen.getByRole("button", { name: "Save Table" })).toBeEnabled();
    });
  });

  describe("unsaved-edit reporting", () => {
    // The page uses this to keep its navigation guard honest — a typed but
    // unsaved edit must not vanish silently when the operator navigates away.
    it("reports dirty while an edit is pending and clean once saved", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.type(screen.getByLabelText("Name"), "!");
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));

      await user.click(screen.getByRole("button", { name: "Save Table" }));
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
    });
  });

  describe("deletion", () => {
    it("delegates deletion to the page", async () => {
      const user = userEvent.setup();
      renderForm();

      await user.click(screen.getByRole("button", { name: "Delete Table" }));

      expect(onDelete).toHaveBeenCalledWith("table-a");
    });
  });

  describe("unmount (#7318 review)", () => {
    it("reports not-dirty on unmount so the page's nav guard disarms after delete or deselection", async () => {
      const user = userEvent.setup();
      const { unmount } = renderForm();

      await user.type(screen.getByLabelText("Name"), "!");
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));

      unmount();

      expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    });
  });

  describe("section", () => {
    beforeEach(() => {
      // jsdom has none; the open listbox scrolls to its active option.
      window.HTMLElement.prototype.scrollIntoView = vi.fn();
    });

    it("lists the floor plan's sections and 'No section'", () => {
      renderForm(TABLE, SECTIONS);

      fireEvent.click(screen.getByRole("combobox", { name: "Section" }));

      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "No section",
        "Main Dining",
        "Bar",
      ]);
    });

    it("shows the table's current section", () => {
      renderForm({ ...TABLE, sectionId: "section-bar" }, SECTIONS);

      expect(screen.getByRole("combobox", { name: "Section" })).toHaveTextContent("Bar");
    });

    it("shows 'No section' for a table without a section", () => {
      renderForm(TABLE, SECTIONS);

      expect(screen.getByRole("combobox", { name: "Section" })).toHaveTextContent("No section");
    });

    it("saves a chosen section as sectionId", async () => {
      const user = userEvent.setup();
      renderForm(TABLE, SECTIONS);

      fireEvent.click(screen.getByRole("combobox", { name: "Section" }));
      fireEvent.click(screen.getByRole("option", { name: "Main Dining" }));
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() =>
        expect(onSave).toHaveBeenCalledWith("table-a", { sectionId: "section-main" })
      );
    });

    it("saves 'No section' as sectionId null", async () => {
      const user = userEvent.setup();
      renderForm({ ...TABLE, sectionId: "section-bar" }, SECTIONS);

      fireEvent.click(screen.getByRole("combobox", { name: "Section" }));
      fireEvent.click(screen.getByRole("option", { name: "No section" }));
      await user.click(screen.getByRole("button", { name: "Save Table" }));

      await waitFor(() => expect(onSave).toHaveBeenCalledWith("table-a", { sectionId: null }));
    });

    it("marks the form dirty when only the section changes", () => {
      renderForm(TABLE, SECTIONS);

      fireEvent.click(screen.getByRole("combobox", { name: "Section" }));
      fireEvent.click(screen.getByRole("option", { name: "Bar" }));

      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
      expect(screen.getByRole("button", { name: "Save Table" })).toBeEnabled();
    });

    it("renders no Section field when no sections are offered (non-manager)", () => {
      renderForm(TABLE);

      expect(screen.queryByRole("combobox", { name: "Section" })).toBeNull();
    });
  });
});

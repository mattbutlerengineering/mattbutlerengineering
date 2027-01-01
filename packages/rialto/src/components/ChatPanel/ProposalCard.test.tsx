import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, it, expect, vi } from "vitest";
import { ProposalCard, type ProposalCardProps } from "./ProposalCard.js";
import type { FieldDescriptor } from "./useChatStream.js";

const FIELDS: FieldDescriptor[] = [
  { field: "guestName", kind: "text", label: "Guest", value: "Ada" },
  { field: "partySize", kind: "partySize", label: "Party size", value: 2 },
  { field: "notes", kind: "longText", label: "Notes" },
];

function renderCard(props: Partial<ProposalCardProps> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <ProposalCard
      title="New reservation"
      fields={FIELDS}
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />
  );
  return { ...view, onConfirm, onCancel };
}

const confirmButton = () => screen.getByRole("button", { name: "Confirm action" });
const cancelButton = () => screen.getByRole("button", { name: "Cancel action" });

describe("ProposalCard", () => {
  it("confirms the edited values keyed by field, omitting fields with no value", async () => {
    const { onConfirm } = renderCard();
    const guest = screen.getByRole("textbox", { name: /Guest/ });
    await userEvent.clear(guest);
    await userEvent.type(guest, "Grace");
    await userEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledWith({ guestName: "Grace", partySize: 2 });
  });

  it("does not confirm a number below the field min", async () => {
    const { onConfirm } = renderCard({
      fields: [{ field: "workers", kind: "number", label: "Test workers", value: 4, min: 1 }],
    });
    const workers = screen.getByRole("spinbutton", { name: /Test workers/ });
    await userEvent.clear(workers);
    await userEvent.type(workers, "-3");
    await userEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledWith({ workers: 1 });
  });

  it("does not confirm zero when the field min is 1", async () => {
    const { onConfirm } = renderCard({
      fields: [
        { field: "timeout", kind: "number", label: "Job timeout (minutes)", value: 12, min: 1 },
      ],
    });
    const timeout = screen.getByRole("spinbutton", { name: /Job timeout/ });
    await userEvent.clear(timeout);
    await userEvent.type(timeout, "0");
    await userEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledWith({ timeout: 1 });
  });

  it("includes a number typed just before Confirm", async () => {
    const { onConfirm } = renderCard();
    const party = screen.getByRole("spinbutton", { name: /Party size/ });
    await userEvent.clear(party);
    await userEvent.type(party, "6");
    await userEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledWith({ guestName: "Ada", partySize: 6 });
  });

  it("confirms a tag committed with Enter and never submits the uncommitted draft", async () => {
    const { onConfirm } = renderCard({
      fields: [{ field: "diet", kind: "tags", label: "Dietary notes", value: ["vegan"] }],
    });
    const tags = screen.getByRole("textbox", { name: "Dietary notes" });
    await userEvent.type(tags, "nuts{Enter}gl");
    await userEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledWith({ diet: ["vegan", "nuts"] });
  });

  it("submits once on a double click", async () => {
    const { onConfirm } = renderCard();
    await userEvent.dblClick(confirmButton());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("allows another confirm after an error comes back, keeping the edits", async () => {
    const { onConfirm, onCancel, rerender } = renderCard();
    await userEvent.type(screen.getByRole("textbox", { name: /Guest/ }), " L");
    await userEvent.click(confirmButton());
    rerender(
      <ProposalCard
        title="New reservation"
        fields={FIELDS}
        onConfirm={onConfirm}
        onCancel={onCancel}
        formError="Save failed"
      />
    );
    await userEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onConfirm).toHaveBeenLastCalledWith({ guestName: "Ada L", partySize: 2 });
  });

  it("submits nothing on Cancel", async () => {
    const { onConfirm, onCancel } = renderCard();
    await userEvent.click(cancelButton());
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows an error from props on its field", () => {
    renderCard({ errors: { guestName: "Guest is required" } });
    const guest = screen.getByRole("textbox", { name: /Guest/ });
    expect(guest).toHaveAttribute("aria-invalid", "true");
    expect(guest).toHaveAccessibleDescription("Guest is required");
    expect(screen.queryByRole("alert", { name: "New reservation" })).not.toBeInTheDocument();
  });

  it("shows an error carried on the descriptor", () => {
    renderCard({ fields: [{ ...FIELDS[0]!, error: "Too long" }] });
    expect(screen.getByRole("textbox", { name: /Guest/ })).toHaveAccessibleDescription("Too long");
  });

  it("shows an error for an unknown field as a form error", () => {
    renderCard({ errors: { venueId: "Venue is closed" }, formError: "Could not save" });
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Venue is closed")).toBeInTheDocument();
    expect(within(alert).getByText("Could not save")).toBeInTheDocument();
  });

  it("disables fields and both buttons while pending", async () => {
    const { onConfirm, onCancel } = renderCard({ pending: true });
    expect(confirmButton()).toHaveAttribute("aria-disabled", "true");
    expect(confirmButton()).toHaveAttribute("aria-busy", "true");
    expect(cancelButton()).toBeDisabled();
    expect(screen.getByRole("textbox", { name: /Guest/ })).toBeDisabled();
    await userEvent.click(confirmButton());
    await userEvent.click(cancelButton());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("with editable={false} shows the fields read-only and still confirms every value", async () => {
    const { onConfirm, onCancel } = renderCard({ editable: false });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("Ada")).toBeInTheDocument();
    expect(screen.getByText("Guest")).toBeInTheDocument();
    await userEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledWith({ guestName: "Ada", partySize: 2 });
    await userEvent.click(cancelButton());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("keeps fields editable by default", () => {
    renderCard();
    expect(screen.getByRole("textbox", { name: /Guest/ })).toBeInTheDocument();
  });

  it("renders with and without an icon", () => {
    const { unmount } = renderCard({ icon: <svg data-testid="sticker" /> });
    expect(screen.getByTestId("sticker")).toBeInTheDocument();
    unmount();
    renderCard();
    expect(screen.queryByTestId("sticker")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "New reservation" })).toBeInTheDocument();
  });

  it("fits a 375px width: text wraps and nothing sets a fixed width", () => {
    const css = readFileSync(join(__dirname, "ResourceCards.module.css"), "utf8");
    expect(css).toMatch(/flex-wrap: wrap/);
    expect(css).toMatch(/overflow-wrap: anywhere/);
    expect(css).toMatch(/min-inline-size: 0/);
    expect(css).not.toMatch(/(^|\s)(min-)?(width|inline-size): [1-9]\d*px/m);
  });

  it("has no axe violations", async () => {
    const { container } = renderCard({ formError: "Could not save" });
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("renders external and internal blast-radius callouts above confirm controls", () => {
    const { container, rerender } = renderCard({
      impact: { level: "external", label: "Sends SMS to guest" },
    });
    expect(screen.getByText("Guest-facing")).toBeInTheDocument();
    expect(screen.getByText("Sends SMS to guest")).toBeInTheDocument();
    expect(container.querySelector('[data-impact-level="external"]')).not.toBeNull();
    expect(confirmButton()).toHaveAccessibleDescription(/Sends SMS to guest/);

    rerender(
      <ProposalCard
        title="New reservation"
        fields={FIELDS}
        impact={{ level: "internal", label: "Updates table notes only" }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByText("Internal")).toBeInTheDocument();
    expect(container.querySelector('[data-impact-level="internal"]')).not.toBeNull();

    const css = readFileSync(join(__dirname, "ResourceCards.module.css"), "utf8");
    expect(css).toContain("--rialto-warning");
    expect(css).not.toMatch(/\.impactExternal[\s\S]*?--rialto-accent\b/);
  });
});

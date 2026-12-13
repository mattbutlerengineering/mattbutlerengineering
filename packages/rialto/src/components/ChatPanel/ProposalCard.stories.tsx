import type { Meta, StoryObj } from "@storybook/react-vite";
import { within, expect } from "storybook/test";
import { ProposalCard } from "./ProposalCard";

const meta: Meta<typeof ProposalCard> = {
  title: "Overlay/ProposalCard",
  component: ProposalCard,
  tags: ["autodocs"],
  args: { onConfirm: () => {}, onCancel: () => {} },
};

export default meta;
type Story = StoryObj<typeof ProposalCard>;

export const New: Story = {
  args: {
    title: "New reservation",
    fields: [
      { field: "guestName", kind: "text", label: "Guest", value: "Avery Chen" },
      { field: "partySize", kind: "partySize", label: "Party size", value: 4 },
    ],
  },
};

/** A field with `previous` shows before and after, with a per-field Revert. */
export const FieldDiff: Story = {
  args: {
    title: "Change reservation",
    fields: [
      { field: "guestName", kind: "text", label: "Guest", value: "Avery Chen" },
      { field: "partySize", kind: "partySize", label: "Party size", value: 6, previous: 4 },
      { field: "deposit", kind: "money", label: "Deposit", value: 5000, previous: 2500 },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Revert Party size" })).toBeInTheDocument();
  },
};

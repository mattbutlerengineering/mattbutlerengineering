import type { Meta, StoryObj } from "@storybook/react-vite";
import { within, userEvent, expect } from "storybook/test";
import { UndoToast } from "./UndoToast";

const meta: Meta<typeof UndoToast> = {
  title: "Feedback/UndoToast",
  component: UndoToast,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof UndoToast>;

const UNDO_LATENCY_MS = 600;
const inTenMinutes = () => new Date(Date.now() + 10 * 60_000).toISOString();

export const Default: Story = {
  args: {
    what: "Table 4",
    undoableUntil: inTenMinutes(),
    onUndo: () => new Promise((resolve) => setTimeout(resolve, UNDO_LATENCY_MS)),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Undo" }));
    await expect(await canvas.findByText("Undone")).toBeInTheDocument();
  },
};

/** The host cannot undo this write, so there is no button and no promise of one. */
export const NotUndoable: Story = {
  args: { what: "Table 4" },
};

export const UndoFails: Story = {
  args: {
    what: "Table 4",
    undoableUntil: inTenMinutes(),
    onUndo: () => Promise.reject(new Error("offline")),
  },
};

import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { ChatHistory } from "./ChatHistory";

const NOW = new Date("2026-12-13T12:00:00Z").getTime();
const HOUR = 3_600_000;

const meta: Meta<typeof ChatHistory> = {
  title: "Generative AI/ChatHistory",
  component: ChatHistory,
  tags: ["autodocs"],
  args: {
    now: NOW,
    conversations: [
      { id: "a", title: "Move the Chen party to 8pm", updatedAt: NOW - 5 * HOUR },
      { id: "b", title: "Patio closures this week", updatedAt: NOW - HOUR },
      { id: "c", title: "Pastry order for Saturday", updatedAt: NOW - 50 * HOUR, pending: true },
    ],
    activeId: "b",
    onOpen: fn(),
    onNew: fn(),
    onDelete: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof ChatHistory>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    // The panel fades in, so wait for the rows to be fully opaque instead of asserting on frame one.
    const row = await canvas.findByRole("button", { name: /^Pastry order/ });
    await waitFor(() => expect(row).toBeVisible());
    await userEvent.click(row);
    await expect(args.onOpen).toHaveBeenCalledWith("c");
  },
};

export const Search: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const box = await canvas.findByRole("searchbox", { name: "Search chats" });
    await waitFor(() => expect(box).toBeVisible());
    await userEvent.type(box, "patio");
    await waitFor(() => expect(canvas.getAllByRole("listitem")).toHaveLength(1));
  },
};

export const DeleteConfirm: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const del = await canvas.findByRole("button", {
      name: "Delete chat: Patio closures this week",
    });
    await waitFor(() => expect(del).toBeVisible());
    await userEvent.click(del);
    await userEvent.click(await canvas.findByRole("button", { name: "Delete" }));
    await expect(args.onDelete).toHaveBeenCalledWith("b");
  },
};

export const Empty: Story = { args: { conversations: [] } };

export const Loading: Story = { args: { state: "loading", conversations: [] } };

export const ErrorState: Story = {
  args: { state: "error", conversations: [], onRetry: fn() },
};

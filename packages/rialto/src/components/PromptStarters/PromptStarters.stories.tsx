import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { PromptStarters } from "./PromptStarters";

const meta: Meta<typeof PromptStarters> = {
  title: "Generative AI/PromptStarters",
  component: PromptStarters,
  tags: ["autodocs"],
  args: { onSelect: fn() },
};

export default meta;
type Story = StoryObj<typeof PromptStarters>;

export const Default: Story = {
  args: {
    starters: [
      {
        label: "Tonight's covers",
        description: "Who is booked, by time",
        prompt: "Who is booked tonight?",
      },
      { label: "Open tables", description: "What is free right now" },
      { label: "No-shows this week" },
    ],
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /Tonight's covers/ }));
    await expect(args.onSelect).toHaveBeenCalledWith("Who is booked tonight?");
  },
};

export const LabelsOnly: Story = {
  args: { starters: ["Any no-shows?", "Who is on the waitlist?"] },
};

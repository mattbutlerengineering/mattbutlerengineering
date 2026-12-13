import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { FollowUpChips } from "./FollowUpChips";

const meta: Meta<typeof FollowUpChips> = {
  title: "Generative AI/FollowUpChips",
  component: FollowUpChips,
  tags: ["autodocs"],
  args: { onSelect: fn() },
};

export default meta;
type Story = StoryObj<typeof FollowUpChips>;

export const Default: Story = {
  args: { suggestions: ["Move them to 8pm", "Email the party", "Hold table 12"] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Email the party" }));
    await expect(args.onSelect).toHaveBeenCalledWith("Email the party");
  },
};

export const OverLimit: Story = {
  args: { suggestions: ["One", "Two", "Three", "Four never shows"] },
};

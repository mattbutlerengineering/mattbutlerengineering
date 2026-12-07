import type { Meta, StoryObj } from "@storybook/react-vite";
import { StickerPeel } from "./StickerPeel";

const meta: Meta<typeof StickerPeel> = {
  title: "Data Display/StickerPeel",
  component: StickerPeel,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { children: "★" },
};

export default meta;
type Story = StoryObj<typeof StickerPeel>;

export const Default: Story = {};

export const Still: Story = { args: { play: false } };

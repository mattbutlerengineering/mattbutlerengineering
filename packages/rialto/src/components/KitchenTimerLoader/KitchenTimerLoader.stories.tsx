import type { Meta, StoryObj } from "@storybook/react-vite";
import { KitchenTimerLoader } from "./KitchenTimerLoader";

const meta: Meta<typeof KitchenTimerLoader> = {
  title: "Data Display/KitchenTimerLoader",
  component: KitchenTimerLoader,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { "aria-label": "Loading" },
};

export default meta;
type Story = StoryObj<typeof KitchenTimerLoader>;

export const Default: Story = {};

export const Small: Story = { args: { size: "sm" } };

export const Large: Story = { args: { size: "lg" } };

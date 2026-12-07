import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperLoader } from "./PaperLoader";

const meta: Meta<typeof PaperLoader> = {
  title: "Data Display/PaperLoader",
  component: PaperLoader,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { "aria-label": "Loading" },
};

export default meta;
type Story = StoryObj<typeof PaperLoader>;

export const Default: Story = {};

export const Large: Story = { args: { size: "lg" } };

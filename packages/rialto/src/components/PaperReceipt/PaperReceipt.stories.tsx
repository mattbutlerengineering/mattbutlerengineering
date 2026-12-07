import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperReceipt } from "./PaperReceipt";

const meta: Meta<typeof PaperReceipt> = {
  title: "Data Display/PaperReceipt",
  component: PaperReceipt,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { children: "84 covers, 31 table turns, 2 no-shows." },
};

export default meta;
type Story = StoryObj<typeof PaperReceipt>;

export const Default: Story = {};

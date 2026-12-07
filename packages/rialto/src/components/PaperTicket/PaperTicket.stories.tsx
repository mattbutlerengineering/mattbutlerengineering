import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperTicket } from "./PaperTicket";

const meta: Meta<typeof PaperTicket> = {
  title: "Data Display/PaperTicket",
  component: PaperTicket,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { children: "Table for two, Friday at 7:30 PM", stub: "No. 4K2P9XQ1" },
};

export default meta;
type Story = StoryObj<typeof PaperTicket>;

export const Default: Story = {};

export const Attached: Story = { args: { torn: false } };

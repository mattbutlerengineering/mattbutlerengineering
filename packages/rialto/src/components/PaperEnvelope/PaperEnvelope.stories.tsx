import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperEnvelope } from "./PaperEnvelope";

const meta: Meta<typeof PaperEnvelope> = {
  title: "Data Display/PaperEnvelope",
  component: PaperEnvelope,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { front: "For your party", children: "Join us on Friday at 7:30." },
};

export default meta;
type Story = StoryObj<typeof PaperEnvelope>;

export const Default: Story = {};

export const Closed: Story = { args: { open: false } };

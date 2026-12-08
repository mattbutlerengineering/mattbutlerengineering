import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperTear } from "./PaperTear";

const meta: Meta<typeof PaperTear> = {
  title: "Data Display/PaperTear",
  component: PaperTear,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { children: "404", lower: "This page is not here." },
};

export default meta;
type Story = StoryObj<typeof PaperTear>;

export const Default: Story = {};

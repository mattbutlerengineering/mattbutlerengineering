import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperStamp } from "./PaperStamp";

const meta: Meta<typeof PaperStamp> = {
  title: "Data Display/PaperStamp",
  component: PaperStamp,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { children: "Confirmed" },
};

export default meta;
type Story = StoryObj<typeof PaperStamp>;

export const Default: Story = {};

export const Accent: Story = { args: { tone: "accent", children: "On the list" } };

export const Danger: Story = { args: { tone: "danger", children: "Void" } };

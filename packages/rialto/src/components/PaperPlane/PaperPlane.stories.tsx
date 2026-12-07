import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperPlane } from "./PaperPlane";

const meta: Meta<typeof PaperPlane> = {
  title: "Data Display/PaperPlane",
  component: PaperPlane,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: { children: "Your reply is on its way." },
};

export default meta;
type Story = StoryObj<typeof PaperPlane>;

export const Default: Story = {};

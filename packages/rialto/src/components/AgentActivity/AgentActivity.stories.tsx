import type { Meta, StoryObj } from "@storybook/react-vite";
import { AgentActivity } from "./AgentActivity";

const meta: Meta<typeof AgentActivity> = {
  title: "Generative AI/AgentActivity",
  component: AgentActivity,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof AgentActivity>;

export const Running: Story = {
  args: {
    steps: [
      { id: "1", label: "Looked up tonight's bookings", status: "done" },
      { id: "2", label: "Checking table availability", status: "running" },
    ],
  },
};

export const Done: Story = {
  args: {
    steps: [
      { id: "1", label: "Looked up tonight's bookings", status: "done" },
      { id: "2", label: "Checked table availability", status: "done" },
    ],
  },
};

export const Failed: Story = {
  args: {
    steps: [
      { id: "1", label: "Looked up tonight's bookings", status: "done" },
      {
        id: "2",
        label: "Moving the booking",
        status: "failed",
        detail: "Table 12 was already taken at 8pm.",
      },
    ],
  },
};

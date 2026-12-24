import type { Meta, StoryObj } from "@storybook/react-vite";
import { AgentMark } from "./AgentMark";

const meta: Meta<typeof AgentMark> = {
  title: "Generative AI/AgentMark",
  component: AgentMark,
  tags: ["autodocs"],
  argTypes: {
    state: {
      control: "select",
      options: ["idle", "thinking", "working", "streaming", "awaiting", "incognito"],
    },
    size: {
      control: "inline-radio",
      options: ["sm", "md", "lg"],
    },
  },
};

export default meta;
type Story = StoryObj<typeof AgentMark>;

export const Idle: Story = {
  args: { state: "idle" },
};

export const Thinking: Story = {
  args: { state: "thinking" },
};

export const Working: Story = {
  args: { state: "working" },
};

export const Streaming: Story = {
  args: { state: "streaming" },
};

export const Awaiting: Story = {
  args: { state: "awaiting" },
};

export const Incognito: Story = {
  args: { state: "incognito" },
};

export const AllStates: Story = {
  render: () => (
    <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
      <AgentMark state="idle" />
      <AgentMark state="thinking" />
      <AgentMark state="working" />
      <AgentMark state="streaming" />
      <AgentMark state="awaiting" />
      <AgentMark state="incognito" />
    </div>
  ),
};

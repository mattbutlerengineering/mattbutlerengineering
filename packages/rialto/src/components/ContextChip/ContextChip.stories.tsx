import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { within, userEvent, expect } from "storybook/test";
import { ContextChip } from "./ContextChip";

const meta: Meta<typeof ContextChip> = {
  title: "Overlay/ContextChip",
  component: ContextChip,
  tags: ["autodocs"],
};

export default meta;

function Controlled(args: ComponentProps<typeof ContextChip>) {
  const [active, setActive] = useState(args.active);
  return <ContextChip {...args} active={active} onActiveChange={setActive} />;
}
type Story = StoryObj<typeof ContextChip>;

export const Default: Story = {
  render: (args) => <Controlled {...args} />,
  args: { label: "Reservation #123 · Fri 7pm", active: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Stop using this screen" }));
    await expect(canvas.getByText("Not shared with the agent")).toBeInTheDocument();
  },
};

export const NotShared: Story = {
  args: { label: "Reservation #123 · Fri 7pm", active: false, onActiveChange: () => {} },
};

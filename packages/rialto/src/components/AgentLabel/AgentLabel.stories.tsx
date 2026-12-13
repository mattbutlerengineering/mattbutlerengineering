import type { Meta, StoryObj } from "@storybook/react-vite";
import { within, userEvent, expect } from "storybook/test";
import { AgentLabel } from "./AgentLabel";

const meta: Meta<typeof AgentLabel> = {
  title: "Overlay/AgentLabel",
  component: AgentLabel,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof AgentLabel>;

export const Default: Story = {
  args: {
    did: "Moved the party of 6 from table 2 to table 4.",
    dataUsed: ["Floor plan", "Tonight's reservations"],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /AI/ }));
    await expect(within(document.body).getByRole("dialog")).toBeInTheDocument();
  },
};

/** Nothing to explain: plain text, not a button. */
export const NoDetail: Story = {
  args: {},
};

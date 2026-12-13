import type { Meta, StoryObj } from "@storybook/react-vite";
import { PlanPreview } from "./PlanPreview";

const steps = [
  { id: "a", label: "Find the 7pm bookings" },
  { id: "b", label: "Move them to 8pm" },
  { id: "c", label: "Message the guests" },
];

const meta: Meta<typeof PlanPreview> = {
  title: "Generative AI/PlanPreview",
  component: PlanPreview,
  tags: ["autodocs"],
  args: { steps, onProceed: () => {}, onCancel: () => {}, onEdit: () => {} },
};

export default meta;
type Story = StoryObj<typeof PlanPreview>;

export const BeforeStart: Story = {};

export const Running: Story = { args: { progress: 1 } };

export const AllDone: Story = { args: { progress: 3 } };

export const Held: Story = { args: { heldReason: "Another chat is saving a change." } };

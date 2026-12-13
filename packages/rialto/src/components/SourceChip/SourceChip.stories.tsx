import type { Meta, StoryObj } from "@storybook/react-vite";
import { within, expect } from "storybook/test";
import { SourceChip } from "./SourceChip";

const meta: Meta<typeof SourceChip> = {
  title: "Data Display/SourceChip",
  component: SourceChip,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof SourceChip>;

export const Link: Story = {
  args: { n: 1, label: "Reservation for Avery Chen", href: "/reservations/42" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("link", { name: "Source 1: Reservation for Avery Chen" })
    ).toBeInTheDocument();
  },
};

/** No safe href: a plain chip, still named for the record. */
export const NoLink: Story = {
  args: { n: 2, label: "Guest note" },
};

export const InASentence: Story = {
  render: () => (
    <p>
      Avery Chen booked for four on Friday
      <SourceChip n={1} label="Reservation for Avery Chen" href="/reservations/42" />, with a nut
      allergy
      <SourceChip n={2} label="Guest note" />.
    </p>
  ),
};

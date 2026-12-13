import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { ChoiceCard } from "./ChoiceCard";

const meta: Meta<typeof ChoiceCard> = {
  title: "Generative AI/ChoiceCard",
  component: ChoiceCard,
  tags: ["autodocs"],
  args: {
    prompt: "Which service is this for?",
    options: [
      { value: "lunch", label: "Lunch" },
      { value: "dinner", label: "Dinner" },
    ],
    onAnswer: fn(),
    onSkip: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof ChoiceCard>;

export const Single: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("radio", { name: "Dinner" }));
    await userEvent.click(canvas.getByRole("button", { name: "Send answer" }));
    await expect(args.onAnswer).toHaveBeenCalledWith({ values: ["dinner"], text: "Dinner" });
  },
};

export const Multi: Story = { args: { multi: true } };

export const WithOther: Story = {
  args: { allowOther: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("radio", { name: "Other" }));
    // The card fades in, so wait for it to be fully opaque instead of asserting on frame one.
    await waitFor(() => expect(canvas.getByRole("textbox", { name: "Your answer" })).toBeVisible());
  },
};

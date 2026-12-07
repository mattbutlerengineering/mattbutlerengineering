import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperFold, type PaperFoldProps } from "./PaperFold";
import { Button } from "../Button/Button";
import { Stack } from "../Stack/Stack";

const meta: Meta<typeof PaperFold> = {
  title: "Data Display/PaperFold",
  component: PaperFold,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  argTypes: {
    open: { control: "boolean" },
    size: { control: { type: "select" }, options: ["sm", "md", "lg"] },
  },
  args: {
    cover: "Dinner",
    start: "Starters — burrata, charred leeks",
    children: "Mains — short rib, wild mushroom risotto",
    end: "Desserts — olive oil cake",
  },
};

export default meta;
type Story = StoryObj<typeof PaperFold>;

export const Default: Story = {};

export const Folded: Story = { args: { open: false } };

function Replayable(props: PaperFoldProps) {
  const [open, setOpen] = useState(false);
  return (
    <Stack gap="lg" align="center">
      <Button size="sm" onClick={() => setOpen((value) => !value)}>
        {open ? "Fold" : "Unfold"}
      </Button>
      <PaperFold {...props} open={open} />
    </Stack>
  );
}

export const Interactive: Story = { render: (args) => <Replayable {...args} /> };

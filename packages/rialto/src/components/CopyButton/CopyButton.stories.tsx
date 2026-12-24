import type { Meta, StoryObj } from "@storybook/react-vite";
import { CopyButton } from "./CopyButton";

const meta: Meta<typeof CopyButton> = {
  title: "Foundation/CopyButton",
  component: CopyButton,
  parameters: {
    layout: "centered",
  },
  tags: ["autodocs"],
  argTypes: {
    variant: {
      control: "select",
      options: ["primary", "secondary", "ghost"],
    },
    size: {
      control: "select",
      options: ["sm", "md", "lg"],
    },
    resetDelay: {
      control: "number",
    },
    onCopy: { action: "copied" },
    onError: { action: "error" },
  },
};

export default meta;
type Story = StoryObj<typeof CopyButton>;

export const Default: Story = {
  args: {
    value: "RES-4821",
    label: "Copy confirmation code",
  },
};

export const WithLabel: Story = {
  args: {
    value: "https://rialto.example/invite/osteria",
    children: "Copy invite link",
    copiedLabel: "Link copied",
    variant: "secondary",
  },
};

export const Secondary: Story = {
  args: {
    value: "sk_live_example_1234",
    label: "Copy API key",
    variant: "secondary",
  },
};

export const Primary: Story = {
  args: {
    value: "RES-4821",
    children: "Copy code",
    variant: "primary",
  },
};

export const Sizes: Story = {
  render: () => (
    <div style={{ display: "flex", alignItems: "center", gap: "var(--rialto-space-sm)" }}>
      <CopyButton value="RES-4821" size="sm" variant="secondary" label="Copy small" />
      <CopyButton value="RES-4821" size="md" variant="secondary" label="Copy medium" />
      <CopyButton value="RES-4821" size="lg" variant="secondary" label="Copy large" />
    </div>
  ),
};

export const Disabled: Story = {
  args: {
    value: "RES-4821",
    disabled: true,
    variant: "secondary",
  },
};

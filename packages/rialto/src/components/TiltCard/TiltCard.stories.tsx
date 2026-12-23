import type { Meta, StoryObj } from "@storybook/react-vite";
import { TiltCard } from "./TiltCard";

const meta: Meta<typeof TiltCard> = {
  title: "Data Display/TiltCard",
  component: TiltCard,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  args: {
    "aria-label": "Interactive card",
    tilt: true,
    showFlipButton: true,
  },
};

export default meta;
type Story = StoryObj<typeof TiltCard>;

export const Default: Story = {
  args: {
    front: (
      <div
        style={{
          blockSize: "100%",
          padding: "var(--rialto-space-lg)",
          background: "var(--rialto-surface-elevated)",
          border: "1px solid var(--rialto-border)",
          borderRadius: "inherit",
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        }}
      >
        <span style={{ fontSize: "var(--rialto-text-xs)", color: "var(--rialto-text-secondary)" }}>
          ISO/IEC 7810 ID-1
        </span>
        <strong style={{ fontFamily: "var(--rialto-font-display)" }}>Front face</strong>
      </div>
    ),
    back: (
      <div
        style={{
          blockSize: "100%",
          padding: "var(--rialto-space-lg)",
          background: "var(--rialto-surface-tinted)",
          border: "1px solid var(--rialto-border)",
          borderRadius: "inherit",
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <strong style={{ fontFamily: "var(--rialto-font-display)" }}>Back face</strong>
      </div>
    ),
  },
};

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Stack } from "../Stack";
import { Text } from "../Text";
import { HOSPITALITY_SCENES, HospitalityScene } from "./HospitalityScene";

const SCENE_LABELS = {
  door: "Holding the door",
  chair: "Pulling out a chair",
  candle: "Lighting a candle",
  pour: "Pouring a glass",
  cloche: "Lifting a cloche",
} as const;

const meta: Meta<typeof HospitalityScene> = {
  title: "Data Display/HospitalityScene",
  component: HospitalityScene,
  parameters: { layout: "padded" },
  tags: ["autodocs"],
  args: {
    scene: "door",
    "aria-label": "Welcoming you inside",
  },
};

export default meta;
type Story = StoryObj<typeof HospitalityScene>;

export const Gallery: Story = {
  render: () => (
    <Stack direction="row" gap="xl" wrap align="end">
      {HOSPITALITY_SCENES.map((scene) => (
        <Stack key={scene} gap="xs" align="center">
          <HospitalityScene scene={scene} aria-label={SCENE_LABELS[scene]} size="lg" />
          <Text variant="caption" color="secondary">
            {SCENE_LABELS[scene]}
          </Text>
        </Stack>
      ))}
    </Stack>
  ),
};

export const Door: Story = {
  args: { scene: "door", "aria-label": "Holding the door open" },
};

export const Chair: Story = {
  args: { scene: "chair", "aria-label": "Pulling out a chair" },
};

export const Candle: Story = {
  args: { scene: "candle", "aria-label": "Lighting a table candle" },
};

export const Pour: Story = {
  args: { scene: "pour", "aria-label": "Pouring a glass of wine" },
};

export const Cloche: Story = {
  args: { scene: "cloche", "aria-label": "Lifting a cloche" },
};

export const Sizes: Story = {
  render: () => (
    <Stack direction="row" gap="xl" align="end">
      <HospitalityScene scene="candle" size="sm" aria-label="Lighting a candle, small" />
      <HospitalityScene scene="candle" size="md" aria-label="Lighting a candle, medium" />
      <HospitalityScene scene="candle" size="lg" aria-label="Lighting a candle, large" />
    </Stack>
  ),
};

export const PlayOnce: Story = {
  args: { scene: "cloche", loop: false, "aria-label": "Revealing the dish once" },
};

export const Paused: Story = {
  args: { scene: "pour", paused: true, "aria-label": "Paused wine pour" },
};

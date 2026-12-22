import { useState } from "react";
import {
  Button,
  Card,
  DataList,
  HOSPITALITY_SCENES,
  HospitalityScene,
  Stack,
  Text,
  type HospitalitySceneName,
} from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";

const SCENE_META: Record<HospitalitySceneName, { title: string; moment: string; label: string }> = {
  door: {
    title: "Holding the door",
    moment: "Welcome / arrival",
    label: "Holding the door open",
  },
  chair: {
    title: "Pulling out a chair",
    moment: "Seating / attentiveness",
    label: "Pulling out a chair",
  },
  candle: {
    title: "Lighting a candle",
    moment: "Preparation / ambiance",
    label: "Lighting a table candle",
  },
  pour: {
    title: "Pouring a glass",
    moment: "Care / service rhythm",
    label: "Pouring a glass of wine",
  },
  cloche: {
    title: "Lifting a cloche",
    moment: "Presentation / delight",
    label: "Lifting a cloche",
  },
};

const SIZES = ["sm", "md", "lg"] as const;

export function HospitalityScenePage() {
  const [size, setSize] = useState<(typeof SIZES)[number]>("lg");
  const [loop, setLoop] = useState(true);
  const [paused, setPaused] = useState(false);
  const [replayKey, setReplayKey] = useState(0);

  return (
    <ComponentPageLayout
      name="HospitalityScene"
      description="Five low-fidelity vector vignettes depicting classic acts of hospitality — holding the door open, pulling out a chair, lighting a table candle, pouring a glass, and lifting a cloche."
    >
      <Section title="Gallery">
        <Stack gap="lg">
          <Stack direction="row" gap="md" wrap align="center">
            <Stack direction="row" gap="xs" role="group" aria-label="Scene size">
              {SIZES.map((option) => (
                <Button
                  key={option}
                  size="sm"
                  variant={size === option ? "primary" : "secondary"}
                  aria-pressed={size === option}
                  onClick={() => setSize(option)}
                >
                  {option}
                </Button>
              ))}
            </Stack>

            <Stack direction="row" gap="xs" role="group" aria-label="Playback mode">
              <Button
                size="sm"
                variant={loop ? "primary" : "secondary"}
                aria-pressed={loop}
                onClick={() => {
                  setLoop(true);
                  setReplayKey((k) => k + 1);
                }}
              >
                Loop
              </Button>
              <Button
                size="sm"
                variant={!loop ? "primary" : "secondary"}
                aria-pressed={!loop}
                onClick={() => {
                  setLoop(false);
                  setReplayKey((k) => k + 1);
                }}
              >
                Play once
              </Button>
            </Stack>

            <Button
              size="sm"
              variant="secondary"
              aria-pressed={paused}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? "Resume" : "Pause"}
            </Button>
          </Stack>

          <Stack direction="row" gap="lg" wrap align="stretch">
            {HOSPITALITY_SCENES.map((scene) => {
              const meta = SCENE_META[scene];
              return (
                <Card
                  key={`${scene}-${replayKey}`}
                  variant="elevated"
                  style={{
                    padding: "var(--rialto-space-lg)",
                    minInlineSize: "10.5rem",
                  }}
                >
                  <Stack gap="sm" align="center">
                    <HospitalityScene
                      scene={scene}
                      size={size}
                      loop={loop}
                      paused={paused}
                      aria-label={meta.label}
                    />
                    <Stack gap="xs" align="center">
                      <Text variant="label">{meta.title}</Text>
                      <Text variant="caption" color="secondary">
                        {meta.moment}
                      </Text>
                    </Stack>
                  </Stack>
                </Card>
              );
            })}
          </Stack>
        </Stack>
      </Section>

      <Section title="Sizes">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Stack direction="row" align="end" justify="center" gap="xl" wrap>
            {SIZES.map((s) => (
              <Stack key={s} gap="xs" align="center">
                <HospitalityScene
                  scene="candle"
                  size={s}
                  aria-label={`Lighting a table candle, ${s}`}
                />
                <Text variant="caption" color="secondary">
                  {s}
                </Text>
              </Stack>
            ))}
          </Stack>
        </Card>
      </Section>

      <Section title="Props">
        <PropsTable component="HospitalityScene" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Role", value: 'role="img"; the SVG drawing is aria-hidden' },
            { label: "Name", value: "aria-label is required — describe the hospitality moment" },
            {
              label: "Pause control (WCAG 2.2.2)",
              value: "Automatically pauses offscreen via IntersectionObserver and supports paused",
            },
            {
              label: "Reduced motion",
              value: "Each scene holds still in its clearest completed hospitality pose",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

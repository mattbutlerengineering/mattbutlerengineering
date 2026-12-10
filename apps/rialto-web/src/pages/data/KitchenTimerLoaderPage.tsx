import { Card, DataList, KitchenTimerLoader, Stack } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";

export function KitchenTimerLoaderPage() {
  return (
    <ComponentPageLayout
      name="KitchenTimerLoader"
      description="An indeterminate loader: a kitchen timer counts down, rings with a shake, then winds back up."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Stack direction="row" align="center" justify="center" gap="xl" wrap>
            <KitchenTimerLoader aria-label="Plating your order, small" size="sm" />
            <KitchenTimerLoader aria-label="Plating your order" />
            <KitchenTimerLoader aria-label="Plating your order, large" size="lg" />
          </Stack>
        </Card>
      </Section>

      <Section title="Props">
        <PropsTable component="KitchenTimerLoader" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Name", value: "aria-label is required; the loader is an image" },
            { label: "Progress", value: "None, and no sound" },
            { label: "Reduced motion", value: "A still timer, partly wound" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

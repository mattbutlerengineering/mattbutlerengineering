import { Card, DataList, PaperLoader, Stack } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";

export function PaperLoaderPage() {
  return (
    <ComponentPageLayout
      name="PaperLoader"
      description="An indeterminate loader: a sheet folds in half, then in quarters, then opens flat."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Stack align="center">
            <PaperLoader aria-label="Finding tables" size="lg" />
          </Stack>
        </Card>
      </Section>

      <Section title="Props">
        <PropsTable component="PaperLoader" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Name", value: "aria-label is required; the loader is an image" },
            { label: "Reduced motion", value: "A still sheet, folded in half" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

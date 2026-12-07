import { Card, DataList, PaperStamp } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";
import { Replay } from "./Replay";

export function PaperStampPage() {
  return (
    <ComponentPageLayout
      name="PaperStamp"
      description="An ink rubber stamp that presses onto the page once, for a rare verdict such as a confirmed booking."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Replay>
            <PaperStamp>Confirmed</PaperStamp>
          </Replay>
        </Card>
      </Section>

      <Section title="Props">
        <PropsTable component="PaperStamp" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Label", value: "The stamp is real text, not an image" },
            { label: "Reduced motion", value: "The stamp is already on the page" },
            { label: "Color", value: "The word carries the meaning; tone only reinforces it" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

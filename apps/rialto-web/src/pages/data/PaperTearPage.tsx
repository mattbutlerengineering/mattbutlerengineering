import { Card, DataList, PaperTear } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";
import { Replay } from "./Replay";

export function PaperTearPage() {
  return (
    <ComponentPageLayout
      name="PaperTear"
      description="A sheet torn in two along a ragged edge, for a missing page or a broken link."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Replay>
            <PaperTear lower="This page is not here.">404</PaperTear>
          </Replay>
        </Card>
      </Section>

      <Section title="Props">
        <PropsTable component="PaperTear" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Content", value: "Both halves stay readable" },
            { label: "Reduced motion", value: "The sheet is already torn" },
            { label: "Order", value: "The upper half is read first" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

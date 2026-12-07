import { Card, DataList, PaperEnvelope } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";
import { Replay } from "./Replay";

export function PaperEnvelopePage() {
  return (
    <ComponentPageLayout
      name="PaperEnvelope"
      description="An envelope whose flap swings open and whose letter slides out, for invitations."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Replay>
            <PaperEnvelope front="For your party">Join us on Friday at 7:30.</PaperEnvelope>
          </Replay>
        </Card>
      </Section>

      <Section title="Props">
        <PropsTable component="PaperEnvelope" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Closed", value: "The letter is inert and hidden; only the front is read" },
            { label: "Reduced motion", value: "The envelope snaps between closed and open" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

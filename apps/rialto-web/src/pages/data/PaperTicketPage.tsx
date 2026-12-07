import { Card, DataList, PaperTicket } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";
import { Replay } from "./Replay";

export function PaperTicketPage() {
  return (
    <ComponentPageLayout
      name="PaperTicket"
      description="A paper ticket with a tear-off stub for rare keepsakes: a confirmed booking, a place in a queue. The stub tears along the perforation when the ticket appears."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Replay>
            <PaperTicket stub="No. 4K2P9XQ1">Table for two, Friday at 7:30 PM</PaperTicket>
          </Replay>
        </Card>
      </Section>

      <Section title="Props">
        <PropsTable component="PaperTicket" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Stub", value: "The stub stays on the page and is read after the body" },
            { label: "Reduced motion", value: "The stub is already torn; nothing moves" },
            { label: "Right to left", value: "The stub leans the other way" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

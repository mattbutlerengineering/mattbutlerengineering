import { Card, DataList, PaperReceipt } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { Replay } from "./Replay";

export function PaperReceiptPage() {
  return (
    <ComponentPageLayout
      name="PaperReceipt"
      description="A receipt that feeds out of a printer slot, for a closing tally and other occasional summaries."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Replay>
            <PaperReceipt>84 covers, 31 table turns</PaperReceipt>
          </Replay>
        </Card>
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Content", value: "Real text, readable throughout" },
            { label: "Reduced motion", value: "The receipt is already printed" },
            { label: "Decoration", value: "The slot is hidden from screen readers" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

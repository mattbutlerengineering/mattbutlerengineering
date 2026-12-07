import { Card, DataList, StickerPeel, Text } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { PropsTable } from "../components/PropsTable";
import { Replay } from "./Replay";

export function StickerPeelPage() {
  return (
    <ComponentPageLayout
      name="StickerPeel"
      description="Presses its child onto the page like a sticker, once, with a curled corner that flattens."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Replay>
            <StickerPeel>
              <Text variant="display">Booked</Text>
            </StickerPeel>
          </Replay>
        </Card>
      </Section>

      <Section title="Props">
        <PropsTable component="StickerPeel" />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            {
              label: "Semantics",
              value: "The wrapper adds no role or name; the child keeps its own",
            },
            { label: "Reduced motion", value: "The sticker is already flat" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

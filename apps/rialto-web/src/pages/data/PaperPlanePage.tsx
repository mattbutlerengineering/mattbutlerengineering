import { Card, DataList, PaperPlane } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { Replay } from "./Replay";

export function PaperPlanePage() {
  return (
    <ComponentPageLayout
      name="PaperPlane"
      description="A folded paper plane that swoops once and comes to rest, for the moment something is sent."
    >
      <Section title="Demo">
        <Card variant="elevated" style={{ padding: "var(--rialto-space-xl)" }}>
          <Replay>
            <PaperPlane>Your reply is on its way.</PaperPlane>
          </Replay>
        </Card>
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            { label: "Plane", value: "Decorative and hidden from screen readers" },
            { label: "Reduced motion", value: "The plane is already at rest" },
            { label: "Announcements", value: "Announce the send from your own live region" },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

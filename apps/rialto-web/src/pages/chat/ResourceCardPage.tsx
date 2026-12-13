import { DataList, ResourceCard } from "@mattbutlerengineering/rialto";
import type { FieldDescriptor } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const FIELDS: readonly FieldDescriptor[] = [
  { field: "covers", kind: "number", label: "Covers booked", value: 112 },
  { field: "capacity", kind: "number", label: "Capacity", value: 140 },
  { field: "waitlist", kind: "number", label: "On waitlist", value: 6 },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Use a card for a single record the agent looked up.",
    dont: "Paste the record into the reply as a markdown table.",
    why: "A card keeps field kinds, formatting and the source.",
  },
  {
    do: 'Title the card with the thing and the moment, such as "Tonight\'s covers".',
    dont: 'Title it "Result".',
    why: "A user scanning back through a long chat finds cards by title.",
  },
  {
    do: "Let the server derive the card from the read tool result.",
    dont: "Ask the model to also render the same data with render_component.",
    why: "Two renderings of one result is noise, and the model can mistype values.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Use a Proposal Card when the user must be able to change a value.",
    dont: "Use a Resource Card for something the user will want to edit.",
    why: "Resource cards are read-only; the user would have to re-prompt to change a field.",
  },
  {
    do: "Show only the fields the question needs.",
    dont: "Dump every field of the record.",
    why: "A long card reads as a form and buries the answer.",
  },
];

export function ResourceCardPage() {
  return (
    <ComponentPageLayout
      name="Resource Card"
      description="A read-only result the agent looked up, shown with the same field kinds as a proposal. Use it for lookups. Use a Proposal Card for writes."
    >
      <Section title="Default">
        <div className={styles.cardFrame}>
          <ResourceCard title="Tonight's covers" fields={FIELDS} />
        </div>
      </Section>

      <Section title="Props">
        <PropsTable component="ResourceCard" />
      </Section>

      <Section title="Best practices">
        <DoDont items={BEST_PRACTICES} />
      </Section>

      <Section title="Anti-patterns">
        <DoDont items={ANTI_PATTERNS} />
      </Section>

      <Section title="Accessibility">
        <DataList
          items={[
            {
              label: "Heading",
              value: "The title is a heading. Set headingLevel to follow the page outline.",
            },
            {
              label: "Reading order",
              value: "Fields render in the order given.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

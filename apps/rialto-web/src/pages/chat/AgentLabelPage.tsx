import { AgentLabel, DataList, Text } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Put the label on every record and card the agent wrote or changed.",
    dont: "Label only the ones that went wrong.",
    why: "Staff can tell agent work from their own only if it is always marked.",
  },
  {
    do: 'Say what changed in staff words: "Moved the party to table 4."',
    dont: 'Show a tool name such as "update_reservation".',
    why: "The popover is for the person checking the work, not the developer.",
  },
  {
    do: "List the data the agent used as nouns staff know, such as the floor plan.",
    dont: "List ids or table names from the database.",
    why: "A reader can only verify a source they recognise.",
  },
  {
    do: "Keep the built-in line that asks staff to check the results.",
    dont: 'Replace it with a trust seal such as "Verified by AI".',
    why: "The agent can be wrong, and the label should say so.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Leave did and dataUsed off when there is nothing to explain; it then renders as plain text.",
    dont: "Open an empty popover from a badge that looks pressable.",
    why: "A button that explains nothing is a dead end for keyboard and screen reader users.",
  },
  {
    do: "Use it as a mark of origin.",
    dont: "Use it as a status that changes, or as decoration.",
    why: "Use Badge for status. This one promises an explanation.",
  },
  {
    do: "Give each label its own explanation.",
    dont: "Repeat one generic sentence on every row.",
    why: "A line that never differs stops being read.",
  },
];

export function AgentLabelPage() {
  return (
    <ComponentPageLayout
      name="Agent Label"
      description="A small AI badge for work the agent wrote. It opens a short explanation: what the agent did, which data it used, and a reminder to check the result."
    >
      <Section title="Default">
        <Text variant="body" color="secondary">
          Tab to the badge and press Enter. Escape closes it and returns focus to the badge.
        </Text>
        <div className={styles.labelRow}>
          <Text variant="body">Table 4, party of 6</Text>
          <AgentLabel
            did="Moved the party of 6 from table 2 to table 4 because table 2 is booked at 8:00 PM."
            dataUsed={["Floor plan", "Tonight's reservations"]}
          />
        </div>
      </Section>

      <Section title="With nothing to explain">
        <Text variant="body" color="secondary">
          Without did or dataUsed it is plain text and not in the tab order.
        </Text>
        <div className={styles.labelRow}>
          <Text variant="body">Table 5, party of 2</Text>
          <AgentLabel />
        </div>
      </Section>

      <Section title="Props">
        <PropsTable component="AgentLabel" />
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
              label: "Keyboard",
              value:
                "With content it is a button in the tab order. Enter or Space opens it, Escape closes it and returns focus to the badge.",
            },
            {
              label: "Name",
              value:
                'The button is named "AI: what the agent did". The visible "AI" is part of the name.',
            },
            {
              label: "Touch",
              value: "The badge is small; its hit area reaches 44px.",
            },
            {
              label: "Announcements",
              value: "None. Opening is a user action, so nothing is announced on its own.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

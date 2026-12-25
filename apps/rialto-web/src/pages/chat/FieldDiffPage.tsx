import { ChatPanel, DataList, ProposalCard, Text } from "@mattbutlerengineering/rialto";
import type {
  ActionDescription,
  FieldDescriptor,
  PendingAction,
} from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import { mockStream } from "./mockStream";
import styles from "./chat-pages.module.css";

const FIELDS: readonly FieldDescriptor[] = [
  { field: "guestName", kind: "text", label: "Guest", value: "Avery Chen" },
  { field: "partySize", kind: "partySize", label: "Party size", value: 6, previous: 4 },
  { field: "deposit", kind: "money", label: "Deposit", value: 5000, previous: 2500 },
  { field: "date", kind: "date", label: "Date", value: "2026-12-19", previous: "2026-12-18" },
  { field: "time", kind: "time", label: "Time", value: "20:00", previous: "19:00" },
];

const DOMAIN_CONTEXT = {
  schemas: [
    {
      name: "Reservation",
      description: "A booking at the venue",
      fields: "id, guestName, partySize, date, time",
    },
  ],
};

function describeAction(action: PendingAction): ActionDescription {
  return { title: `Change ${String(action.toolInput.guestName ?? "booking")}`, details: [] };
}

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Send `previous` only for fields the change touches.",
    dont: "Send `previous` for every field.",
    why: "A diff row on an untouched field is noise that hides the real change.",
  },
  {
    do: "Let the user revert one field and keep the rest of the change.",
    dont: "Offer only Cancel for the whole card when one value is wrong.",
    why: "Reverting a field is cheaper than asking the agent again.",
  },
  {
    do: "Send values in the field's own kind, so money, dates and times format themselves.",
    dont: 'Send a pre-formatted string such as "$25.00" as the previous value.',
    why: "Both sides go through the same formatter, so they stay comparable and localized.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: 'Say "was" and "now" in text, with the old value struck through.',
    dont: "Mark the change with red and green alone.",
    why: "Color alone fails for color-blind users and screen readers.",
  },
  {
    do: "Leave the card unchanged when no field has `previous`.",
    dont: "Show an empty diff for a brand-new record.",
    why: "A new record has nothing to compare with.",
  },
];

export function FieldDiffPage() {
  return (
    <ComponentPageLayout
      name="Field Diff"
      description="Before and after for one field of a change the agent proposes, with a Revert. It appears inside a Proposal Card when a field carries previous."
    >
      <Section title="Live demo">
        <Text variant="body" color="secondary">
          Four fields changed, so each shows the old value, the new value and a Revert. Guest did
          not change and shows only its editor. Revert puts the old value back in the field.
        </Text>
        <div className={styles.cardFrame}>
          <ProposalCard
            title="Change Avery Chen"
            fields={FIELDS}
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </div>
      </Section>

      <Section title="In the chat">
        <Text variant="body" color="secondary">
          Runs on a scripted stream with no backend. Send the starter to get a change proposal.
        </Text>
        <div className={styles.panelFrame}>
          <ChatPanel
            standalone
            welcome={{
              title: "Preview a booking change",
              description: "Ask to update Avery's reservation to compare before and after.",
            }}
            onClose={() => {}}
            api="/mock-agent"
            stream={mockStream}
            domainContext={DOMAIN_CONTEXT}
            getAccessToken={() => "demo"}
            suggestions={["Change Avery's booking to 6 people at 8"]}
            describeAction={describeAction}
          />
        </div>
      </Section>

      <Section title="Wire shape">
        <DataList
          items={[
            {
              label: "previous",
              value:
                "Optional on a field descriptor. The value before the change, in the same kind as value. Shown only when present and different from value.",
            },
            {
              label: "Current value",
              value:
                "The now side follows the user's edits, so it matches what Confirm will send. Revert is off once it equals the old value.",
            },
          ]}
        />
      </Section>

      <Section title="Props">
        <PropsTable component="ProposalCard" />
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
              label: "Not by color",
              value:
                'Each value is led by a visually hidden "was" or "now", and the old value is struck through.',
            },
            {
              label: "Group",
              value: "Each diff is a group named by the field's label.",
            },
            {
              label: "Revert",
              value:
                'A button named for its field, such as "Revert Party size". It is a touch target of at least 44px on touch devices and locks with the card.',
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

import { DataList, ProposalCard, Text } from "@mattbutlerengineering/rialto";
import type { FieldDescriptor } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const FIELDS: readonly FieldDescriptor[] = [
  { field: "guestName", kind: "text", label: "Guest", value: "Avery Chen" },
  { field: "partySize", kind: "partySize", label: "Party size", value: 4 },
  { field: "date", kind: "date", label: "Date", value: "2026-12-18" },
  { field: "time", kind: "time", label: "Time", value: "19:00" },
];

const FIELD_KINDS = [
  { label: "text, longText", value: "Free text. longText for notes." },
  { label: "number, money", value: "Plain number, or minor units shown as currency." },
  { label: "boolean", value: "A toggle." },
  { label: "date, time", value: "Locale-formatted pickers." },
  {
    label: "partySize, table, days",
    value: "Hospitality controls for covers, a table, and days of the week.",
  },
  { label: "tags, select", value: "Multi-choice tags, or one option from a list." },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: 'Give the card a title that names the effect, such as "Book Avery Chen".',
    dont: 'Title it "Confirm action".',
    why: "The title is what people read before they press Confirm.",
  },
  {
    do: "Show every field the agent will write, including ones it defaulted.",
    dont: "Hide defaults and show only what the user mentioned.",
    why: "A hidden default is a surprise after the save.",
  },
  {
    do: "Attach errors to the field they belong to; use formError only for what no field owns.",
    dont: "Put every error in one banner at the top.",
    why: "The user fixes the field, not the banner.",
  },
  {
    do: "Say why a write is held with heldReason.",
    dont: "Disable Confirm with no explanation.",
    why: "A dead button with no reason looks broken.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Keep the card to the fields of one write.",
    dont: "Stack several unrelated writes in one card.",
    why: "Confirm must mean one thing the user can check.",
  },
  {
    do: "Let the user edit a field in place.",
    dont: "Make them cancel and ask the agent again to change one value.",
    why: "Re-prompting to edit is the accordion-editing trap.",
  },
  {
    do: "Confirm guest-facing effects with the recipient and channel in the title or details.",
    dont: "Show only an internal id.",
    why: "Users must see who will be contacted.",
  },
];

export function ProposalCardPage() {
  return (
    <ComponentPageLayout
      name="Proposal Card"
      description="A write the agent proposes, shown as editable fields with Confirm and Cancel. Nothing is saved until the user confirms."
    >
      <Section title="Default">
        <div className={styles.cardFrame}>
          <ProposalCard
            title="Book Avery Chen"
            fields={FIELDS}
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </div>
      </Section>

      <Section title="With blast-radius callout">
        <Text variant="body" color="secondary">
          Mark guest-facing writes with <code>impact</code> so staff notice external messages above
          the confirm controls.
        </Text>
        <div className={styles.cardFrame}>
          <ProposalCard
            title="Invite Avery Chen back"
            fields={[
              { field: "guest", kind: "text", label: "Guest", value: "Avery Chen" },
              {
                field: "message",
                kind: "longText",
                label: "Message",
                value: "We miss seeing you!",
              },
            ]}
            impact={{ level: "external", label: "Sends message to guest" }}
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </div>
        <div className={styles.cardFrame}>
          <ProposalCard
            title="Update table note"
            fields={[{ field: "notes", kind: "longText", label: "Notes", value: "VIP booth" }]}
            impact={{ level: "internal", label: "Internal update only" }}
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </div>
      </Section>

      <Section title="With a field error">
        <Text variant="body" color="secondary">
          The server rejected one field. The error sits on that field and the rest stay editable.
        </Text>
        <div className={styles.cardFrame}>
          <ProposalCard
            title="Book Avery Chen: 7:00 PM is full"
            fields={FIELDS}
            errors={{ time: "No tables free at 7:00 PM." }}
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </div>
      </Section>

      <Section title="Pending and held">
        <div className={styles.cardFrame}>
          <ProposalCard
            title="Book Avery Chen: saving"
            fields={FIELDS}
            pending
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </div>
        <div className={styles.cardFrame}>
          <ProposalCard
            title="Book Avery Chen: held for another chat"
            fields={FIELDS}
            heldReason="Another chat is confirming a booking. Finish there first."
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </div>
      </Section>

      <Section title="Field kinds">
        <DataList items={[...FIELD_KINDS]} />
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
              label: "Heading",
              value: "The title is a heading. Set headingLevel to follow the page outline.",
            },
            {
              label: "Errors",
              value:
                "Each error marks its field invalid, is linked to it, and is announced as an alert.",
            },
            {
              label: "Pending",
              value:
                "While a save runs, Confirm shows a loading state and both buttons lock. A held card says why next to the buttons.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

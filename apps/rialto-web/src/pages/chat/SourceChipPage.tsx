import { ChatPanel, DataList, SourceChip, Text } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import { mockStream } from "./mockStream";
import styles from "./chat-pages.module.css";

const DOMAIN_CONTEXT = {
  schemas: [
    {
      name: "Reservation",
      description: "A booking at the venue",
      fields: "id, guestName, partySize, date, time",
    },
  ],
};

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Put the chip right after the claim it supports.",
    dont: "Collect every chip at the end of the reply.",
    why: "A reader checks one claim at a time.",
  },
  {
    do: 'Name the record in the venue\'s words, such as "Reservation for Avery Chen".',
    dont: 'Label every chip "Source".',
    why: "The label is the chip's accessible name and its tooltip.",
  },
  {
    do: "Link to the venue's own record, as a relative path.",
    dont: "Link to a page the venue cannot open or edit.",
    why: "The point is to let the venue check the claim against its own data.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Leave a chip as a plain, non-link chip when the href is not a relative path or https.",
    dont: "Render javascript:, data: or http: hrefs as links.",
    why: "The model's text is untrusted. Unsafe hrefs never become links.",
  },
  {
    do: "Cite only numbers that have a source.",
    dont: "Write [^3] when only two sources arrived.",
    why: "An unmatched token stays as typed, which reads as a bug.",
  },
];

export function SourceChipPage() {
  return (
    <ComponentPageLayout
      name="Source Chip"
      description="A numbered inline citation that opens the venue record behind a claim, so people can check what the agent says against their own records."
    >
      <Section title="Default">
        <Text variant="body" color="primary">
          Avery Chen is booked for four on Friday at 7:00 PM
          <SourceChip
            n={1}
            label="Reservation for Avery Chen"
            href="/reservations/42"
            preview={{
              title: "Avery Chen",
              subtitle: "Fri 7:00 PM · Party of 4",
              badge: "Confirmed",
              details: [
                { label: "Table", value: "T12 (Main room)" },
                { label: "Notes", value: "Nut allergy" },
              ],
            }}
          />
          . Avery is allergic to nuts
          <SourceChip n={2} label="Guest note from Avery Chen" />.
        </Text>
        <Text variant="caption" color="secondary">
          The first chip is a link with a structured HoverCard preview. The second has no href or
          preview, so it is a plain chip with a native title tooltip, still named for its record.
        </Text>
      </Section>

      <Section title="In the chat">
        <Text variant="body" color="secondary">
          Runs on a scripted stream with no backend. Send the starter to get a reply with citations.
        </Text>
        <div className={styles.panelFrame}>
          <ChatPanel
            standalone
            welcome={{
              title: "Ask with record citations",
              description: "Ask about a guest to inspect numbered source chips and previews.",
            }}
            onClose={() => {}}
            api="/mock-agent"
            stream={mockStream}
            domainContext={DOMAIN_CONTEXT}
            getAccessToken={() => "demo"}
            suggestions={["Who is Avery Chen?"]}
          />
        </div>
      </Section>

      <Section title="Wire shape">
        <DataList
          items={[
            {
              label: "Token",
              value:
                "[^1] in an assistant reply is the first of the message's sources, [^2] the second.",
            },
            {
              label: "sources event",
              value:
                '{ type: "sources", sources: [{ id, label, href?, kind?, preview?: { title, subtitle?, badge?, details? } }] }. A sources field on a text line works too. Sources merge by id.',
            },
            {
              label: "Spatial highlight",
              value:
                "Pass onHighlightRecord on ChatPanel or SourceChip to illuminate the matching record (kind + id) while hovered or focused without auto-navigating.",
            },
            {
              label: "href",
              value:
                "A same-origin relative path or an https URL. Anything else renders a non-link chip.",
            },
            {
              label: "Never sent back",
              value: "Sources are shown, not sent to the server with the next message.",
            },
          ]}
        />
      </Section>

      <Section title="Props">
        <PropsTable component="SourceChip" />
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
              label: "Name",
              value:
                '"Source 1: Reservation for Avery Chen". The visible number is hidden from assistive technology; the name carries the record.',
            },
            {
              label: "Keyboard",
              value:
                "A link chip takes Tab focus and opens on Enter. A plain chip is not focusable.",
            },
            {
              label: "Touch target",
              value: "The chip reads small in a sentence; its hit area is 44px.",
            },
            {
              label: "Motion",
              value: "Only a color change on hover, and none under reduced motion.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

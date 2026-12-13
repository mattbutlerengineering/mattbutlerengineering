import { useState } from "react";
import { DataList, FollowUpChips, Text } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { CodeBlock } from "../components/CodeBlock";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const NEXT_STEPS = ["Email Avery the details", "Hold table 12 for them", "Move to 8 PM"];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Offer one to three next steps that follow from this reply.",
    dont: "Add chips to every reply by habit.",
    why: "A chip with no real next move is noise; offer none instead.",
  },
  {
    do: "Write each chip as a complete request the person could have typed.",
    dont: 'Label chips like a menu ("Options", "More").',
    why: "The text is sent as their turn, so it must read as theirs.",
  },
  {
    do: "Show chips under the latest reply only.",
    dont: "Leave chips under older replies.",
    why: "Old chips answer a moment that has passed.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Keep it to three; the component drops the rest.",
    dont: "Offer a row of five generic questions.",
    why: "Choosing among many costs more than typing.",
  },
  {
    do: "Use a Choice Card when the agent needs a detail to go on.",
    dont: "Use chips to ask a question the agent cannot continue without.",
    why: "Chips are optional nudges; a question needs an answer and a Skip.",
  },
  {
    do: "Clear the chips when the next message is sent.",
    dont: "Keep them after the person has typed something else.",
    why: "Stale chips look like the agent ignored what was said.",
  },
];

export function FollowUpChipsPage() {
  const [sent, setSent] = useState<string | null>(null);
  return (
    <ComponentPageLayout
      name="Follow Up Chips"
      description="One to three next steps offered under the latest reply. A tap sends the chip's text as the next turn."
    >
      <Section title="Default">
        <div className={styles.cardFrame}>
          <FollowUpChips suggestions={NEXT_STEPS} onSelect={setSent} />
        </div>
        <Text variant="body" color="secondary" role="status">
          {sent ? `Sent: ${sent}` : "Choose a chip to send it."}
        </Text>
      </Section>

      <Section title="Stream event">
        <Text variant="body" color="secondary">
          The agent sends a <code>suggestions</code> line. ChatPanel shows it under the latest
          reply, clears it on the next send, and ignores an empty or malformed one.
        </Text>
        <CodeBlock>
          {`{ "type": "suggestions", "items": ["Email Avery the details", "Hold table 12"] }`}
        </CodeBlock>
      </Section>

      <Section title="Props">
        <PropsTable component="FollowUpChips" />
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
              label: "Group",
              value: "The chips sit in a group named from the locale (Suggested next steps).",
            },
            {
              label: "Keyboard",
              value: "Tab moves between chips. Enter and Space send the focused one.",
            },
            { label: "Targets", value: "Every chip is at least 44px tall; text is at least 12px." },
            {
              label: "Announcements",
              value: "Not a live region. The reply is announced; the chips are found by Tab.",
            },
            { label: "Motion", value: "A fade-in on appear; none under prefers-reduced-motion." },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

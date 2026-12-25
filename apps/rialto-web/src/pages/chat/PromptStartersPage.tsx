import { useState } from "react";
import { DataList, PromptStarters, Text } from "@mattbutlerengineering/rialto";
import type { Starter } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { CodeBlock } from "../components/CodeBlock";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const STARTERS: readonly Starter[] = [
  {
    label: "Tonight's covers",
    description: "112 of 140 booked",
    prompt: "How many covers do we have tonight?",
  },
  { label: "Open tables", description: "Four free from 8:30 PM", prompt: "Which tables are open?" },
  { label: "Waitlist", description: "Six parties waiting" },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Build starters from the open record: tonight's covers, a table that needs a decision.",
    dont: "Ship the same fixed list to every venue and every hour.",
    why: "The empty state is the one moment the agent can show it knows this venue.",
  },
  {
    do: "Write the label in the venue's nouns and the description as the result you get.",
    dont: 'Write "Ask me anything" or "Get started".',
    why: "A card that could belong to any product teaches nothing.",
  },
  {
    do: "Send the full request as the prompt when the label is short.",
    dont: "Make people finish a half-written sentence.",
    why: "One tap should be enough to get an answer.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Offer two to four starters.",
    dont: "Fill the screen with a grid of icon cards.",
    why: "More choices than the person can read is a menu, not a nudge.",
  },
  {
    do: "Hide the cards once the conversation starts.",
    dont: "Keep them above the replies.",
    why: "Starters are for an empty chat; after a reply, offer Follow Up Chips instead.",
  },
  {
    do: "Make the icon decorative and keep the label as the name.",
    dont: "Rely on the icon to say what the card does.",
    why: "Icons alone are not an accessible name.",
  },
];

export function PromptStartersPage() {
  const [sent, setSent] = useState<string | null>(null);
  return (
    <ComponentPageLayout
      name="Prompt Starters"
      description="Cards on an empty chat that show what to ask, built from what is on record. Choosing one sends it as the first message."
    >
      <Section title="Default">
        <div className={styles.cardFrame}>
          <PromptStarters starters={STARTERS} onSelect={setSent} />
        </div>
        <Text variant="body" color="secondary" role="status">
          {sent ? `Sent: ${sent}` : "Choose a card to send it."}
        </Text>
      </Section>

      <Section title="In the Chat Panel">
        <Text variant="body" color="secondary">
          Pass a Starter object (with optional decorative icon, live description, and full prompt)
          in the ChatPanel <code>suggestions</code> prop. Passing any Starter object switches the
          empty state from bare chips to the structured Ways to start card group.
        </Text>
        <CodeBlock>
          {`<ChatPanel
  suggestions={[
    {
      icon: <ReservationSticker />,
      label: "Tonight's covers",
      description: "112 of 140 booked",
      prompt: "How many covers do we have tonight?",
    },
    { label: "Open tables", description: "Four free from 8:30 PM" },
  ]}
/>`}
        </CodeBlock>
      </Section>

      <Section title="Props">
        <PropsTable component="PromptStarters" />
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
              value: "The cards sit in a group named from the locale (Ways to start).",
            },
            {
              label: "Keyboard",
              value: "Tab moves between cards. Enter and Space send the focused one.",
            },
            { label: "Targets", value: "Every card is at least 44px tall; text is at least 12px." },
            { label: "Motion", value: "A fade-in on appear; none under prefers-reduced-motion." },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

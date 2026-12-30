import { useState } from "react";
import { ChoiceCard, DataList, Text } from "@mattbutlerengineering/rialto";
import type { ChoiceOption } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { CodeBlock } from "../components/CodeBlock";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const SERVICES: readonly ChoiceOption[] = [
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
];

const AREAS: readonly ChoiceOption[] = [
  { value: "patio", label: "Patio" },
  { value: "bar", label: "Bar" },
  { value: "dining", label: "Dining room" },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Ask one question at a time, in the venue's words.",
    dont: "Stack several cards and make the person answer them all.",
    why: "One decision is easy to check; a form in a chat is not.",
  },
  {
    do: "Offer two to five answers, and Other when the list may miss the case.",
    dont: "Trap the person in a list that does not fit.",
    why: "Other and Skip keep the person in control of the conversation.",
  },
  {
    do: "Set multi only when several answers can be true together.",
    dont: "Use checkboxes for a choice that has one answer.",
    why: "The control shape tells people how many they may pick.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Ask only what the agent cannot work out from the record.",
    dont: "Ask for a detail the venue's data already holds.",
    why: "A needless question is work the agent should have done.",
  },
  {
    do: "Use a Proposal Card to confirm a write.",
    dont: "Use a Choice Card for Yes or No on a booking.",
    why: "A write needs its fields in view; a choice only picks a direction.",
  },
  {
    do: "Always offer Skip.",
    dont: "Block the chat until the question is answered.",
    why: "The person may want to ask something else first.",
  },
];

export function ChoiceCardPage() {
  const [singleSent, setSingleSent] = useState<string | null>(null);
  const [multiSent, setMultiSent] = useState<string | null>(null);
  return (
    <ComponentPageLayout
      name="Choice Card"
      description="A clarifying question with listed answers, an Other field and Skip. One at a time; the answer goes back as the next user turn."
    >
      <Section title="Single choice with Other">
        <div className={styles.cardFrame}>
          <ChoiceCard
            prompt="Which service is this for?"
            options={SERVICES}
            allowOther
            onAnswer={(answer) => setSingleSent(answer.text)}
            onSkip={() => setSingleSent("Skip")}
          />
        </div>
        <Text variant="body" color="secondary" role="status">
          {singleSent ? `Sent: ${singleSent}` : "Answer or skip to send."}
        </Text>
      </Section>

      <Section title="Multiple choice">
        <div className={styles.cardFrame}>
          <ChoiceCard
            prompt="Where can we seat them?"
            options={AREAS}
            multi
            onAnswer={(answer) => setMultiSent(answer.text)}
            onSkip={() => setMultiSent("Skip")}
          />
        </div>
        <Text variant="body" color="secondary" role="status">
          {multiSent ? `Sent: ${multiSent}` : "Answer or skip to send."}
        </Text>
      </Section>

      <Section title="Stream event">
        <Text variant="body" color="secondary">
          The agent sends a <code>question</code> line. ChatPanel shows one card at a time, sends
          the answer text (or Skip) as the next user turn, and ignores a question with no options.
        </Text>
        <CodeBlock>
          {`{ "type": "question", "id": "service", "prompt": "Which service?",
  "options": [{ "value": "lunch", "label": "Lunch" }], "allowOther": true }`}
        </CodeBlock>
      </Section>

      <Section title="Props">
        <PropsTable component="ChoiceCard" />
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
              value:
                "A fieldset whose legend is the question; radios for one answer, checkboxes for several.",
            },
            {
              label: "Keyboard",
              value:
                "Arrow keys move between radios. Space toggles a checkbox. Enter in the Other field sends.",
            },
            {
              label: "Other",
              value: "The text field has its own accessible name and appears only when chosen.",
            },
            {
              label: "Targets",
              value: "Every row and button is at least 44px tall; text is at least 12px.",
            },
            { label: "Motion", value: "A fade-in on appear; none under prefers-reduced-motion." },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

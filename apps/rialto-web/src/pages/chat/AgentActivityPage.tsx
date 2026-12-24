import { CalendarSearch, Users } from "lucide-react";
import { AgentActivity, DataList, Text } from "@mattbutlerengineering/rialto";
import type { AgentActivityStep } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const RUNNING: readonly AgentActivityStep[] = [
  {
    id: "1",
    label: "Looked up tonight's bookings",
    status: "done",
    icon: <CalendarSearch size={14} />,
  },
  {
    id: "2",
    label: "Checking table availability",
    status: "running",
    icon: <Users size={14} />,
  },
];

const DONE: readonly AgentActivityStep[] = [
  { id: "1", label: "Looked up tonight's bookings", status: "done" },
  { id: "2", label: "Checked table availability", status: "done" },
  { id: "3", label: "Drafted the booking", status: "done" },
];

const FAILED: readonly AgentActivityStep[] = [
  { id: "1", label: "Looked up tonight's bookings", status: "done" },
  {
    id: "2",
    label: "Moving the booking",
    status: "failed",
    detail: "Table 12 was already taken at 8:00 PM. Nothing was changed.",
  },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: 'Word each step as work in the venue\'s nouns: "Checking table availability".',
    dont: 'Show a tool id such as "list_today_reservations".',
    why: "Staff read the step to know what the agent is touching.",
  },
  {
    do: "Keep a failed step open and put what went wrong, and what was left unchanged, in detail.",
    dont: "Fold a failure away with the steps that worked.",
    why: "A hidden failure is the one staff find out about from a guest.",
  },
  {
    do: "Let it fold to a one-line summary when every step is done.",
    dont: "Leave a long list of finished steps above the answer.",
    why: "After the run, the answer matters and the trail is for the curious.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Show every step as its own row.",
    dont: 'Replace the steps with one spinner line that says "Working...".',
    why: "A single line hides what the agent is doing and cannot show a failure.",
  },
  {
    do: "Let the host announce progress once, in its single status region.",
    dont: "Add aria-live to the step list.",
    why: "Two live regions read the same step twice. AgentActivity is not one.",
  },
  {
    do: "Show state as a word and an icon.",
    dont: "Tell running from failed by colour alone.",
    why: "Colour alone fails for colour-blind staff and screen readers.",
  },
];

export function AgentActivityPage() {
  return (
    <ComponentPageLayout
      name="Agent Activity"
      description="What the agent is doing, one row per step, in words staff would use. Open while it works, folded to a summary when it is done."
    >
      <Section title="Running">
        <Text variant="body" color="secondary">
          A vertical progress rail connects each step. Running steps show a plum ring and shimmer
          sweep, and optional icons add context beside the label.
        </Text>
        <div className={styles.cardFrame}>
          <AgentActivity steps={RUNNING} />
        </div>
      </Section>

      <Section title="Done">
        <Text variant="body" color="secondary">
          Once every step is done it folds to one line. Press it to see the steps again.
        </Text>
        <div className={styles.cardFrame}>
          <AgentActivity steps={DONE} />
        </div>
      </Section>

      <Section title="Failed, with detail">
        <Text variant="body" color="secondary">
          A failure stays open. Press the step to read what came back.
        </Text>
        <div className={styles.cardFrame}>
          <AgentActivity steps={FAILED} />
        </div>
      </Section>

      <Section title="In the Chat Panel">
        <Text variant="body" color="secondary">
          Chat Panel feeds it from tool_status lines and the describeTool prop, so the words are the
          host&apos;s. Try &quot;How many covers do we have tonight?&quot; on the Chat Panel page.
        </Text>
      </Section>

      <Section title="Props">
        <PropsTable component="AgentActivity" />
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
              label: "Live region",
              value:
                "None. The panel's one visually hidden status region announces the running tool, so a screen reader hears each step once.",
            },
            {
              label: "State",
              value: 'Every row says "Running", "Done" or "Failed" in text, not only by icon.',
            },
            {
              label: "Keyboard",
              value:
                "The summary and any step with detail are buttons with aria-expanded. Enter or Space toggles them. Targets are 44px tall.",
            },
            {
              label: "Motion",
              value:
                "The ring turns only when motion is allowed. Under reduced motion it sits still.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

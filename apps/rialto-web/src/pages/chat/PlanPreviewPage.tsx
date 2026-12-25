import { DataList, PlanPreview, Text } from "@mattbutlerengineering/rialto";
import type { PlanStep } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const STEPS: readonly PlanStep[] = [
  { id: "find", label: "Find tonight's 7:00 PM bookings" },
  { id: "move", label: "Move them to 8:00 PM" },
  { id: "notify", label: "Tell the three guests by text" },
];

const noop = () => {};

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Show every step before anything runs, in the order they will run.",
    dont: "Start the work and show the steps afterward.",
    why: "A plan is only a plan if staff can still say no.",
  },
  {
    do: 'Name guest-facing steps with who and how: "Tell the three guests by text".',
    dont: 'Write "Send notifications".',
    why: "Staff must see who will be contacted and on which channel.",
  },
  {
    do: "Offer Edit so staff can change the plan before it starts.",
    dont: "Make them cancel and ask again to change one step.",
    why: "Re-asking for a small change is the accordion-editing trap.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Use a plan for work with several steps.",
    dont: "Wrap a single write in a plan.",
    why: "One write is a proposal card, with its fields to check.",
  },
  {
    do: "Keep Cancel next to Proceed until the plan starts.",
    dont: "Offer Proceed with no way out.",
    why: "A one-way button is not consent.",
  },
  {
    do: "Say plainly what each step does.",
    dont: "List tool names or internal ids.",
    why: "Steps are read by people deciding whether to go ahead.",
  },
];

export function PlanPreviewPage() {
  return (
    <ComponentPageLayout
      name="Plan Preview"
      description="The steps of a multi-step action, shown before it starts, with Proceed, Edit and Cancel. Once staff proceed it shows what is done, in progress and next."
    >
      <Section title="Before it starts">
        <Text variant="body" color="secondary">
          Staff can toggle individual steps off before clicking Proceed; the enabled step ids are
          passed to <code>onProceed(selectedStepIds)</code>.
        </Text>
        <div className={styles.cardFrame}>
          <PlanPreview steps={STEPS} onProceed={noop} onEdit={noop} onCancel={noop} />
        </div>
      </Section>

      <Section title="Running">
        <Text variant="body" color="secondary">
          The buttons go once the plan starts, so it cannot start twice. The in-progress step uses
          the same vertical rail, plum ring, and shimmer sweep as Agent Activity.
        </Text>
        <div className={styles.cardFrame}>
          <PlanPreview steps={STEPS} progress={1} onProceed={noop} onCancel={noop} />
        </div>
      </Section>

      <Section title="Done">
        <div className={styles.cardFrame}>
          <PlanPreview steps={STEPS} progress={STEPS.length} onProceed={noop} onCancel={noop} />
        </div>
      </Section>

      <Section title="Held">
        <div className={styles.cardFrame}>
          <PlanPreview
            steps={STEPS}
            heldReason="Another chat is saving a change. Wait for it to finish."
            onProceed={noop}
            onCancel={noop}
          />
        </div>
      </Section>

      <Section title="In the Chat Panel">
        <Text variant="body" color="secondary">
          Chat Panel shows a plan when the stream sends a plan line. Proceed and Cancel go back to
          the agent as the next user turn. Try &quot;Move tonight&apos;s 7pm bookings to 8pm&quot;
          on the Chat Panel page.
        </Text>
      </Section>

      <Section title="Props">
        <PropsTable component="PlanPreview" />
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
              label: "Structure",
              value:
                "An ordered list under a counted heading. The step in progress has aria-current=step.",
            },
            {
              label: "State",
              value: 'Each step says "Done", "In progress" or "Next" in text once the plan runs.',
            },
            {
              label: "Live region",
              value: "None. The panel announces progress once, from its own status region.",
            },
            {
              label: "Held",
              value:
                "When the buttons are held the reason shows beside them and is linked with aria-describedby.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

import { useState } from "react";
import { ChatPanel, ContextChip, DataList, Text } from "@mattbutlerengineering/rialto";
import type { ActionDescription, PendingAction } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { CodeBlock } from "../components/CodeBlock";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import { mockStream } from "./mockStream";
import styles from "./chat-pages.module.css";

const DOMAIN_CONTEXT = { schemas: [] };
const SCREEN_LABEL = "Reservation #123 · Fri 7pm";
const SCREEN_CONTEXT = { reservationId: "123" };
const STARTERS = ["What is on my screen?"];

function describeAction(action: PendingAction): ActionDescription {
  return { title: `Book ${String(action.toolInput.guestName ?? "guest")}`, details: [] };
}

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Name the open record the way staff do: its number and time.",
    dont: "Show a route, an id or a table name.",
    why: "Staff decide whether to share a screen by reading what it is.",
  },
  {
    do: "Leave the screen out of the next request the moment it is removed.",
    dont: "Hide the chip and keep sending the screen.",
    why: "A chip that says the agent cannot see something must be true.",
  },
  {
    do: "Keep venue-wide fields in requestContext and the record in screenContext.",
    dont: "Put the venue in screenContext.",
    why: "Removing the record should not make the agent forget which venue it is in.",
  },
  {
    do: "Offer Use this screen after removing it.",
    dont: "Make staff reload to share the screen again.",
    why: "Removing it was a choice, so undoing the choice should be one press.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Show the chip whenever the agent receives screen data.",
    dont: "Send screen data with no chip.",
    why: "People should be able to see what the agent can see.",
  },
  {
    do: "Say plainly that the screen is not shared.",
    dont: "Show a struck-through chip with no words.",
    why: "State must not rely on a line through text.",
  },
  {
    do: "Use it for what the agent can read.",
    dont: "Use it as a filter or a tag.",
    why: "A Tag removes a value. This controls what an agent is allowed to see.",
  },
];

export function ContextChipPage() {
  const [active, setActive] = useState(true);
  return (
    <ComponentPageLayout
      name="Context Chip"
      description="A chip in the chat composer that names the screen the agent can see, with a button to stop sharing it."
    >
      <Section title="Default">
        <Text variant="body" color="secondary">
          Controlled by the parent. Press the button to stop sharing the screen, then again to share
          it.
        </Text>
        <div>
          <ContextChip label={SCREEN_LABEL} active={active} onActiveChange={setActive} />
        </div>
      </Section>

      <Section title="In the panel">
        <Text variant="body" color="secondary">
          Ask what is on the screen, remove the chip, and ask again. The next request leaves the
          reservation out.
        </Text>
        <div className={styles.panelFrame}>
          <ChatPanel
            standalone
            welcome={{
              title: "Ask about this reservation",
              description: "Remove the screen chip above to see what changes on the next request.",
            }}
            onClose={() => {}}
            api="/mock-agent"
            stream={mockStream}
            domainContext={DOMAIN_CONTEXT}
            getAccessToken={() => "demo"}
            suggestions={STARTERS}
            describeAction={describeAction}
            contextLabel={SCREEN_LABEL}
            screenContext={SCREEN_CONTEXT}
          />
        </div>
        <CodeBlock>
          {`<ChatPanel
  requestContext={{ venueId }}
  contextLabel="Reservation #123 · Fri 7pm"
  screenContext={{ reservationId: "123" }}
  onContextRemove={() => track("agent_context_removed")}
/>`}
        </CodeBlock>
      </Section>

      <Section title="Props">
        <PropsTable component="ContextChip" />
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
              value: 'A group named "What the agent can see".',
            },
            {
              label: "Keyboard",
              value:
                "One button for both states, so focus stays on it when pressed. Enter or Space toggles.",
            },
            {
              label: "State",
              value: 'Written as "Not shared with the agent", never a strike-through alone.',
            },
            { label: "Touch", value: "The hit area reaches 44px." },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

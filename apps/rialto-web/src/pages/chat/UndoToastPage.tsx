import { useState } from "react";
import { ChatPanel, DataList, Text, UndoToast } from "@mattbutlerengineering/rialto";
import type { ActionDescription, PendingAction } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import { mockStream } from "./mockStream";
import styles from "./chat-pages.module.css";

const DOMAIN_CONTEXT = { schemas: [] };
const STARTERS = ["Book a table for 4 tonight at 7"];
const DEMO_WINDOW_MS = 5 * 60_000;
const DEMO_LATENCY_MS = 600;

function describeAction(action: PendingAction): ActionDescription {
  return { title: `Book ${String(action.toolInput.guestName ?? "guest")}`, details: [] };
}

/** Stands in for the host's undo call. */
function fakeUndo(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, DEMO_LATENCY_MS));
}

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Say when Undo ends, as a clock time: Undo until 3:42 PM.",
    dont: "Show only a shrinking bar.",
    why: "A bar cannot be read by a screen reader or compared with the clock.",
  },
  {
    do: "Send undoableUntil only for writes the server can really revert.",
    dont: "Offer Undo and then fail.",
    why: "A promise of Undo that breaks costs more trust than no Undo.",
  },
  {
    do: "Reject onUndo when it fails, so the toast says so and stays open for another try.",
    dont: "Resolve onUndo and hope.",
    why: "Staff must know whether the write is still there.",
  },
  {
    do: "Name the record staff will recognise: Agent saved Table 4.",
    dont: "Name the tool.",
    why: "The toast is what people read to learn what changed.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Treat a message to a guest, a charge or a booking confirmation as final: no undoableUntil, so no Undo.",
    dont: "Offer Undo on a guest-facing effect.",
    why: "The guest has already seen it. Preview it before the write instead (Agent Design Guide).",
  },
  {
    do: "Keep the toast while it is hovered or has focus.",
    dont: "Dismiss it under the pointer or the keyboard.",
    why: "Someone reaching for Undo must not lose it mid-reach.",
  },
  {
    do: "Show no Undo and no mention of one when the host cannot undo.",
    dont: "Show a disabled Undo.",
    why: "A button that never works teaches people to ignore the toast.",
  },
];

export function UndoToastPage() {
  const [shown, setShown] = useState(true);
  const [until] = useState(() => new Date(Date.now() + DEMO_WINDOW_MS).toISOString());
  return (
    <ComponentPageLayout
      name="Undo Toast"
      description="A notice that the agent saved something, with an Undo button and the time Undo works until. It shows Undo only when the host can undo and the server says the write is undoable."
    >
      <Section title="Default">
        <div className={styles.cardFrame}>
          {shown ? (
            <UndoToast
              what="Table 4"
              undoableUntil={until}
              onUndo={fakeUndo}
              onDismiss={() => setShown(false)}
            />
          ) : (
            <Text variant="body" color="secondary">
              Dismissed. Reload the page to see it again.
            </Text>
          )}
        </div>
      </Section>

      <Section title="Without Undo">
        <Text variant="body" color="secondary">
          No onUndo, or no undoableUntil: a plain notice with no button and no promise of one.
        </Text>
        <div className={styles.cardFrame}>
          <UndoToast what="Table 4" />
        </div>
      </Section>

      <Section title="In the panel">
        <Text variant="body" color="secondary">
          Book a table and confirm it. The save report carries undoableUntil, and ChatPanel gets
          onUndo, so the toast follows the saved card.
        </Text>
        <div className={styles.panelFrame}>
          <ChatPanel
            standalone
            welcome={{
              title: "Draft a reversible change",
              description: "Book a table and confirm it to try the undo toast.",
            }}
            onClose={() => {}}
            api="/mock-agent"
            stream={mockStream}
            domainContext={DOMAIN_CONTEXT}
            getAccessToken={() => "demo"}
            suggestions={STARTERS}
            describeAction={describeAction}
            onUndo={fakeUndo}
          />
        </div>
      </Section>

      <Section title="Props">
        <PropsTable component="UndoToast" />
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
              label: "Announcements",
              value:
                "The title and the status line are status regions, so the save and each change of state are announced. The Undo button is outside them. The clock time never ticks, so nothing is re-announced.",
            },
            {
              label: "Keyboard",
              value:
                "Undo is a real button. After it runs, or when the window ends, it stays in place as aria-disabled so focus is never dropped.",
            },
            {
              label: "Dismissal",
              value:
                "Pauses while hovered and never happens while focus is inside. The Undo window itself follows the clock and does not pause.",
            },
            {
              label: "Motion",
              value:
                "The progress bar is hidden from screen readers and omitted under reduced motion.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

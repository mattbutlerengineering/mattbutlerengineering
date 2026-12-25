import { ChatPanel, DataList, Text } from "@mattbutlerengineering/rialto";
import type { ActionDescription, PendingAction, Starter } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { CodeBlock } from "../components/CodeBlock";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import type { PropDef } from "../components/PropsTable";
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

/** Names the effect, not the tool: the title is what people read before Confirm. */
function describeAction(action: PendingAction): ActionDescription {
  const name = String(action.toolInput.guestName ?? "guest");
  return { title: `Book ${name}`, details: [] };
}

const STARTERS: readonly Starter[] = [
  {
    label: "Book a table",
    description: "Draft a booking to confirm",
    prompt: "Book a table for 4 tonight at 7",
  },
  {
    label: "Tonight's covers",
    description: "How full the night is",
    prompt: "How many covers do we have tonight?",
  },
  {
    label: "Move bookings",
    description: "See a plan before it runs",
    prompt: "Move tonight's 7pm bookings to 8pm",
  },
  {
    label: "Ask me a question",
    description: "See a clarifying question",
    prompt: "Ask me which service to book",
  },
];

const TOOL_WORDS: Readonly<Record<string, string>> = {
  get_covers: "Checking covers",
  make_reservation: "Booking the table",
  find_bookings: "Finding the 7:00 PM bookings",
  move_bookings: "Moving them to 8:00 PM",
  notify_guests: "Telling the guests",
};

/** The host's words for a running tool: what staff read in Agent Activity. */
function describeTool(tool: string): string {
  return TOOL_WORDS[tool] ?? tool.replace(/_/g, " ");
}

const STREAM_EVENTS: PropDef[] = [
  {
    name: "text",
    type: "{ content }",
    description: "A piece of the reply. Chunks are joined into one message.",
  },
  {
    name: "tool_status",
    type: "{ tool, status, failed?, pending?, ... }",
    description:
      "A tool started (running) or finished (complete). Drives Agent Activity and the saved state.",
  },
  {
    name: "plan",
    type: "{ planId, steps: [{ id, label }] }",
    description:
      "The steps of a multi-step action, shown as a Plan Preview. Proceed and Cancel go back as the next user turn.",
  },
  {
    name: "element",
    type: "{ element }",
    description: "One generated UI element. Rendered through the registry; see Generative UI.",
  },
  {
    name: "action_request",
    type: "{ actionId, toolName, toolInput, fields? }",
    description:
      "A write waiting for confirmation. With fields it renders a Proposal Card; without, a confirm bar.",
  },
  {
    name: "resource_card",
    type: "{ cardId, toolName, title, fields }",
    description: "A read result shown as a Resource Card.",
  },
  {
    name: "sources",
    type: "{ sources: [{ id, label, href?, kind?, preview? }] }",
    description:
      "Records the reply cites. [^1] in the text is the first one; see Source Chip. Optional preview opens a HoverCard and kind enables onHighlightRecord.",
  },
  {
    name: "permission_denied",
    type: "{ toolName, reason }",
    description: "The caller may not use a tool. Shown as an alert that says how to fix it.",
  },
  {
    name: "suggestions",
    type: "{ items: string[] }",
    description:
      "One to three next steps, shown as Follow Up Chips under the latest reply and cleared on the next send. An empty list is ignored.",
  },
  {
    name: "question",
    type: "{ id, prompt, options: { value, label }[], multi?, allowOther? }",
    description:
      "A clarifying question, shown as a Choice Card one at a time. The answer is sent as the next user turn.",
  },
  { name: "trace", type: "{ traceId }", description: "Id of the turn, used to attach feedback." },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Pass starters that name the open record or the next likely task.",
    dont: "Leave suggestions empty and rely on a placeholder.",
    why: "The empty state is the only moment the agent can teach what it does.",
  },
  {
    do: "Pass a describeAction that names the effect, such as who will be messaged.",
    dont: "Let the panel fall back to the raw tool name on a confirm.",
    why: "People confirm what they can read. A tool name is not a consequence.",
  },
  {
    do: "Send tool_status for every tool so the user sees what is happening.",
    dont: "Stream nothing for ten seconds, then the whole answer.",
    why: "Specific progress is the cheapest trust you can build.",
  },
  {
    do: "Set storageKey so the same conversation follows the user across panels.",
    dont: "Open a fresh conversation in each drawer on each screen.",
    why: "Users repeat themselves when context is lost.",
  },
  {
    do: "Wire onFeedback and send the trace id back.",
    dont: "Ship thumbs buttons that go nowhere.",
    why: "Feedback you cannot trace to a turn cannot be acted on.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Keep Stop and the composer reachable while a reply streams.",
    dont: "Lock the panel until the reply ends.",
    why: "Users must be able to interrupt a wrong answer.",
  },
  {
    do: "Show a permission denial with a path to fix it.",
    dont: 'Say "Something went wrong" for a denied tool.',
    why: "A refusal with no next step is a dead end (ADR-044).",
  },
  {
    do: "Render the panel in a bounded container with a set height.",
    dont: "Drop a standalone panel in a flow with no height.",
    why: "The message list scrolls inside the panel; with no height it grows the page.",
  },
  {
    do: "Let the host app own the network through the stream prop.",
    dont: "Import a fetch client into rialto.",
    why: "Rialto owns no HTTP client, so the panel stays testable and portable.",
  },
];

export function ChatPanelPage() {
  return (
    <ComponentPageLayout
      name="Chat Panel"
      description="The agent conversation surface. A drawer or an inline panel that streams replies, shows what the agent is doing, and renders generated cards and proposals the user can confirm."
    >
      <Section title="Live demo">
        <Text variant="body" color="secondary">
          Runs on a scripted stream with no backend. Try a starter, then confirm the booking.
        </Text>
        <div className={styles.panelFrame}>
          <ChatPanel
            standalone
            headerTitle="Service Assistant"
            welcome={{
              title: "How can I help with tonight's service?",
              description: "Ask about covers, draft a booking, or preview a multi-step change.",
            }}
            onClose={() => {}}
            api="/mock-agent"
            stream={mockStream}
            domainContext={DOMAIN_CONTEXT}
            getAccessToken={() => "demo"}
            suggestions={STARTERS}
            describeAction={describeAction}
            describeTool={describeTool}
            agentScope={{
              title: "Scope & memory",
              content: (
                <Text variant="caption" color="secondary">
                  Reservations: Confirm · Venue memory: 2 active notes
                </Text>
              ),
            }}
          />
        </div>
      </Section>

      <Section title="Usage">
        <Text variant="body" color="secondary">
          The host supplies a stream function. It performs the request and yields each decoded
          NDJSON line. Rialto never makes the request itself.
        </Text>
        <CodeBlock>
          {`<ChatPanel
  api={agentEndpoint}
  stream={streamNdjson}
  domainContext={domainContext}
  getAccessToken={getAccessToken}
  suggestions={starters}
  describeAction={describeAction}
  onFeedback={sendFeedback}
  onClose={close}
/>`}
        </CodeBlock>
      </Section>

      <Section title="Stream events">
        <Text variant="body" color="secondary">
          One JSON object per line. Unknown types are ignored, so the server can add events without
          breaking older clients.
        </Text>
        <PropsTable props={STREAM_EVENTS} />
      </Section>

      <Section title="Props">
        <PropsTable component="ChatPanel" />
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
              label: "Keyboard",
              value:
                "Enter sends. Shift+Enter adds a line. Escape closes the drawer and returns focus.",
            },
            {
              label: "Announcements",
              value:
                'The message list is a labelled group with no live region. One visually hidden status region says "Generating reply" (or the running tool step) while the agent works, and "Reply ready" once when it ends. Each message is an article named "You said" or "Agent said".',
            },
            {
              label: "Presence & controls",
              value:
                "The header renders AgentMark alongside live phase status (Ready, Thinking, Responding, active tool, Needs approval, Incognito). Send and Stop pair inline icons with accessible labels.",
            },
            {
              label: "Motion",
              value:
                "Streaming effects, voice listening cues, and tool skeletons follow useMotionPreset() and prefers-reduced-motion. Zero idle motion sits beside the composer.",
            },
            {
              label: "Voice & loading",
              value:
                "Dictation previews live interim transcript words beside the composer before finalizing into the input. Read tools display shape-matched Skeleton cards via toolSkeleton while results stream in.",
            },
            {
              label: "Docked sidecar & presence",
              value:
                'Pass mode="docked" for a non-modal role="complementary" workspace panel at >= 1024px (automatic modal fallback below 1024px), onExpand to pop into a full view, and onAgentStateChange to surface background status and approval counts. Scrolled-up readers get a floating "New reply" or "Waiting for approval" pill above the composer.',
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

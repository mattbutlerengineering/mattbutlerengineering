import { DataList, Stack, Table, Text } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

const PRINCIPLES = [
  {
    label: "Guide, never a blank box",
    value:
      "Open with starters about the screen in front of the user. Offer follow-ups after each reply. Ask clarifying questions as choices, one at a time.",
  },
  {
    label: "Know the screen",
    value:
      "The open reservation, guest or event is context. Never ask for what is already visible, and show the user what the agent can see.",
  },
  {
    label: "Friction matches risk",
    value:
      "Reads and drafts flow without a gate. Anything a guest will see needs a preview and a confirm. Too many prompts turn into rubber stamps.",
  },
  {
    label: "Say what is happening",
    value: 'Name the step in human words: "Checking Friday\'s covers". Never "Processing…".',
  },
  {
    label: "Edit, don't re-prompt",
    value:
      "Proposals are editable fields. Updates show before and after per field. Users should not retype a request to change one value.",
  },
  {
    label: "Sources beside claims",
    value: "Link each claim to the venue record it came from, next to the claim, not in a footer.",
  },
  {
    label: "Who did what",
    value:
      "Agent actions are labelled as the agent's, on whose behalf, with undo where the action can be undone and a stated window where it cannot.",
  },
  {
    label: "Proactive, rate-limited",
    value:
      "Nudge before service, not during a rush. Respect dismissal. More suggestions do not mean more use.",
  },
  {
    label: "Work without the agent",
    value: "Every task has a non-AI path. The agent is a faster route, never the only one.",
  },
] as const;

type RiskRow = {
  tier: string;
  examples: string;
  behaviour: string;
};

const RISK_ROWS: readonly RiskRow[] = [
  {
    tier: "Read",
    examples: "Covers tonight, a guest's history, a menu item",
    behaviour: "Runs freely. Shows a resource card with the source.",
  },
  {
    tier: "Draft",
    examples: "A proposed booking, a note, a menu edit not yet saved",
    behaviour: "Shown as an editable proposal. Nothing is written until confirmed.",
  },
  {
    tier: "Internal write",
    examples: "Move a table, change a note, update a tag",
    behaviour: "Confirm with a before and after diff. Offer undo.",
  },
  {
    tier: "Guest-facing effect",
    examples: "Send an SMS or email, charge a deposit, cancel a booking",
    behaviour:
      "Always preview recipient and channel, then confirm. Never auto-run, and never skip the gate because the user confirmed something similar earlier.",
  },
];

const PATTERNS: readonly { label: string; value: string }[] = [
  { label: "Starters", value: "Contextual cards in the empty state, built from the open record." },
  { label: "Follow-ups", value: "One to three chips after a reply." },
  {
    label: "Clarifying question",
    value: "Choices with an Other field and Skip; one question at a time.",
  },
  { label: "Activity", value: "Step rows with human verbs that collapse when done." },
  {
    label: "Plan preview",
    value: "Steps shown before a multi-step action, with Proceed, Edit and Cancel.",
  },
  { label: "Proposal", value: "An editable write; diff mode for updates." },
  { label: "Resource card", value: "A read-only result with its source." },
  { label: "Citation", value: "A numbered chip that opens the record behind a claim." },
  { label: "AI label", value: "A keyboard-reachable badge that explains what the agent did." },
  { label: "Undo", value: "A visible way back, with the window stated." },
  { label: "Feedback", value: "Thumbs with an optional reason that never interrupts." },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: 'Offer starters drawn from the open record, such as "Flag the shellfish allergy for Friday\'s party of 8".',
    dont: "Show an empty box with a generic placeholder.",
    why: "A blank box hides what the agent can do and makes the user write the request from scratch.",
  },
  {
    do: "Show a before and after for every field the agent changes.",
    dont: 'Say "Done, I updated the booking" with no detail.',
    why: "People cannot check a change they cannot see.",
  },
  {
    do: "Name the recipient and channel before anything is sent to a guest.",
    dont: 'Send a message after one generic "Are you sure?".',
    why: "Guest-facing effects are the ones that cannot be quietly fixed.",
  },
  {
    do: "Link a claim to the reservation, note or policy it came from.",
    dont: "End the reply with a list of sources.",
    why: "A source only helps if it sits where the claim is.",
  },
  {
    do: "Ask a clarifying question as buttons, with Other and Skip.",
    dont: "Ask three numbered questions in one paragraph.",
    why: "Users lose track of numbered text questions and skip answers.",
  },
  {
    do: "Hold nudges until the user is between tasks and before service starts.",
    dont: "Pop a suggestion mid-rush.",
    why: "Proactivity helps only when timing and volume are controlled.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Gate by risk: reads flow, guest-facing effects always confirm.",
    dont: "Confirm everything, or confirm nothing.",
    why: "Prompts on everything become rubber stamps. Prompts on nothing run irreversible actions unattended.",
  },
  {
    do: "Show reasoning as a short summary, labelled as one.",
    dont: "Present the model's written reasoning as proof of how it decided.",
    why: "Explanations written after the fact invite overtrust.",
  },
  {
    do: "Keep inline cards to a single job with at most two actions.",
    dont: "Build a mini-app in the chat with tabs, nested scroll and its own text input.",
    why: "A card that repeats the composer or hides content behind drill-ins is a worse page.",
  },
  {
    do: 'Say "Checking Friday\'s covers".',
    dont: 'Say "Processing…".',
    why: "Specific progress builds trust and shows what the agent is doing.",
  },
  {
    do: "Hand off to a person with the transcript, a summary and the reason.",
    dont: "Let the agent and the person both reply after a handoff.",
    why: "Two voices confuse the guest and the staff member.",
  },
  {
    do: "Use the AI label to explain what the agent did.",
    dont: "Use it as a decorative sparkle.",
    why: "A label that opens nothing teaches users to ignore it.",
  },
];

const ACCESSIBILITY_RULES = [
  {
    label: "One status region",
    value:
      "Never put aria-live on the streaming message: the screen reader re-reads the whole reply on every token. Use one persistent role=status region for Generating, the finished reply, and errors.",
  },
  {
    label: "Announce completion",
    value:
      'Announce once when the reply is complete, with a fixed phrase such as "Reply ready" and not the reply text: a second copy of the text collides with screen-reader and test queries. Batch long outputs in 2 to 3 second steps.',
  },
  {
    label: "Summaries for dense output",
    value:
      "For tables and code, announce a summary (rows and columns, file and line count) and keep the full content navigable.",
  },
  {
    label: "Message structure",
    value:
      'Wrap each message in an article with a visually hidden "You said" or "Agent said" heading.',
  },
  {
    label: "Motion",
    value:
      "Streaming, typewriter and shimmer effects stop under prefers-reduced-motion. Status text still changes.",
  },
  {
    label: "Focus",
    value:
      "Focus the composer itself, return focus when a card closes, and keep Stop reachable by keyboard.",
  },
];

const METRICS = [
  {
    label: "Acceptance rate",
    value: "Proposals confirmed without edits. Falling means proposals miss.",
  },
  {
    label: "Override rate",
    value:
      "Proposals confirmed after the user edited a field. Shows which fields the agent gets wrong.",
  },
  {
    label: "Reversion rate",
    value: "Actions undone. Above about 5% for a task, stop automating it.",
  },
  { label: "Escalation rate", value: "Handoffs to a person. Roughly 5 to 15% is healthy." },
];

const SOURCES: readonly { label: string; href: string }[] = [
  {
    label: "Apple HIG: Generative AI",
    href: "https://developer.apple.com/design/human-interface-guidelines/generative-ai",
  },
  {
    label: "Microsoft HAX guidelines",
    href: "https://www.microsoft.com/en-us/haxtoolkit/ai-guidelines/",
  },
  {
    label: "Google PAIR: Explainability and trust",
    href: "https://pair.withgoogle.com/chapter/People%20+%20AI%20Guidebook%20-%20Explainability%20+%20Trust.pdf",
  },
  { label: "NN/g: Explainable AI", href: "https://www.nngroup.com/articles/explainable-ai/" },
  {
    label: "NN/g: Prompt controls in GenAI chatbots",
    href: "https://www.nngroup.com/articles/prompt-controls-genai/",
  },
  {
    label: "Atlassian: AI interaction guidelines",
    href: "https://atlassian.design/rovo-ui/ai-interaction-guidelines",
  },
  {
    label: "IBM Carbon: AI label",
    href: "https://carbondesignsystem.com/components/ai-label/usage/",
  },
  {
    label: "OpenAI Apps SDK: UI guidelines",
    href: "https://developers.openai.com/apps-sdk/concepts/ui-guidelines",
  },
  {
    label: "Smashing: Designing agentic AI",
    href: "https://www.smashingmagazine.com/2026/02/designing-agentic-ai-practical-ux-patterns/",
  },
  {
    label: "Smashing: Accessible LLM chat",
    href: "https://www.smashingmagazine.com/2026/11/making-immersive-llm-chat-experiences-more-accessible/",
  },
  { label: "Shape of AI pattern library", href: "https://www.shapeof.ai/" },
];

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function AgentDesignGuidePage() {
  return (
    <ComponentPageLayout
      name="Agent Design Guide"
      description="How the agent should behave in the product: guide the user, know the screen, match friction to risk. Read this before building or changing any chat surface."
    >
      <Section title="Principles">
        <DataList items={[...PRINCIPLES]} />
      </Section>

      <Section title="Match friction to risk">
        <Text variant="body" color="secondary">
          Every agent action sits in one tier. The tier decides the gate. A guest-facing effect is
          the line the agent never crosses on its own.
        </Text>
        <Table<RiskRow>
          columns={[
            { key: "tier", header: "Tier", width: "160px", render: (row) => row.tier },
            { key: "examples", header: "Examples", render: (row) => row.examples },
            { key: "behaviour", header: "Agent behaviour", render: (row) => row.behaviour },
          ]}
          data={[...RISK_ROWS]}
          rowKey={(row) => row.tier}
        />
      </Section>

      <Section title="Patterns">
        <Text variant="body" color="secondary">
          The parts of a good turn. Components for each live in this section as they ship.
        </Text>
        <DataList items={[...PATTERNS]} />
      </Section>

      <Section title="Best practices">
        <DoDont items={BEST_PRACTICES} />
      </Section>

      <Section title="Anti-patterns">
        <DoDont items={ANTI_PATTERNS} />
      </Section>

      <Section title="Accessibility">
        <DataList items={[...ACCESSIBILITY_RULES]} />
      </Section>

      <Section title="Measure trust">
        <Text variant="body" color="secondary">
          Track these per tool. A tool with a rising reversion rate loses automation first.
        </Text>
        <DataList items={[...METRICS]} />
      </Section>

      <Section title="Sources">
        <Stack gap="xs">
          {SOURCES.map((source) => (
            <Text key={source.href} variant="body" as="span">
              <a href={source.href} target="_blank" rel="noopener noreferrer">
                {source.label}
              </a>
            </Text>
          ))}
        </Stack>
      </Section>
    </ComponentPageLayout>
  );
}

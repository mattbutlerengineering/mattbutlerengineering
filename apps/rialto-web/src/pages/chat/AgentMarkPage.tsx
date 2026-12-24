import { AgentMark, DataList, Stack, Text } from "@mattbutlerengineering/rialto";
import type { AgentMarkState } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const STATES: readonly { state: AgentMarkState; note: string }[] = [
  { state: "idle", note: "Calm, static plum outline when ready." },
  { state: "thinking", note: "Plum breathing pulse while composing a reply." },
  { state: "working", note: "Steady slow rotation while a tool runs." },
  { state: "streaming", note: "Verdigris pulse while text streams in." },
  { state: "awaiting", note: "Warm accent fill asking staff to confirm." },
  { state: "incognito", note: "Dashed recessed ring, completely static." },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Pass decorative when adjacent text already names the exact state.",
    dont: "Leave both AgentMark and adjacent status text unhidden for the same state.",
    why: "Duplicate labels force screen readers to announce the same status twice.",
  },
  {
    do: "Place AgentMark in Drawer's icon slot or beside assistant turns.",
    dont: "Replace AgentLabel on agent-written records or summary cards.",
    why: "AgentMark communicates live presence; AgentLabel discloses AI authorship with provenance.",
  },
  {
    do: "Reserve awaiting for moments where staff must confirm or approve.",
    dont: "Keep an ambient active animation running when the agent is idle.",
    why: "Calm resting states reduce fatigue during long shifts.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Pair awaiting with a proposal card or confirmation prompt.",
    dont: "Rely on the amber fill alone to tell staff to act.",
    why: "Color alone fails non-visual and color-blind workflows.",
  },
  {
    do: "Use AgentMark for AI presence states.",
    dont: "Use a three-dot human typing indicator.",
    why: "A presence mark honestly reflects what the agent is doing rather than simulating typing.",
  },
];

export function AgentMarkPage() {
  return (
    <ComponentPageLayout
      name="Agent Mark"
      description="Compact presence mark representing the agent's current state in drawer headers, standalone chat panels, and assistant turns."
    >
      <Section title="States">
        <Text variant="body" color="secondary">
          Six states cover resting, active reasoning, tool calls, streaming replies, confirmation
          prompts, and incognito mode.
        </Text>
        <Stack gap="sm">
          {STATES.map(({ state, note }) => (
            <div key={state} className={styles.labelRow}>
              <AgentMark state={state} size="md" />
              <Text variant="label">{state}</Text>
              <Text variant="body" color="secondary">
                {note}
              </Text>
            </div>
          ))}
        </Stack>
      </Section>

      <Section title="Sizes">
        <div className={styles.labelRow}>
          <AgentMark state="thinking" size="sm" />
          <Text variant="caption" color="secondary">
            sm (20px)
          </Text>
          <AgentMark state="thinking" size="md" />
          <Text variant="caption" color="secondary">
            md (24px)
          </Text>
          <AgentMark state="thinking" size="lg" />
          <Text variant="caption" color="secondary">
            lg (32px)
          </Text>
        </div>
      </Section>

      <Section title="Props">
        <PropsTable component="AgentMark" />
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
              label: "Role",
              value:
                'role="img" with localized aria-label from messages.agentState. Set decorative to hide from assistive technology when paired with visible status text.',
            },
            {
              label: "Non-colour cues",
              value:
                "Incognito switches to a dashed border and eye-off glyph; awaiting adds a central dot; active states animate subtly.",
            },
            {
              label: "Motion",
              value:
                "Resolves through useMotionPreset(). Active states collapse to static opacity 1 and scale 1 under prefers-reduced-motion.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

AgentMarkPage.displayName = "AgentMarkPage";

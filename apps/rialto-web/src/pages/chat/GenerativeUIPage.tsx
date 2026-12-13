import { DataList, Text } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import styles from "./chat-pages.module.css";

const HOW_IT_WORKS = [
  {
    label: "1. Model picks",
    value:
      "The model calls the render_component tool with a flat list of elements, each with a type, props and child ids.",
  },
  {
    label: "2. Server limits",
    value:
      "Only the components on the chat allow-list may be rendered. See CHAT_COMPONENTS in services/agent/src/routes/gen-agent-prompt.ts.",
  },
  {
    label: "3. Stream",
    value: "Complete elements are sent as element lines while the tool input is still streaming.",
  },
  {
    label: "4. Client renders",
    value:
      "ChatPanel looks up each type in the registry prop. An unknown type renders a placeholder, and its known children still render.",
  },
];

const CARD_RULES = [
  { label: "One job", value: "A card answers one question or does one task." },
  { label: "At most two actions", value: "More than two means the card is a page." },
  {
    label: "No tabs, drill-ins or nested scroll",
    value: "Inline content should be readable where it lands.",
  },
  {
    label: "Tokens only",
    value: "Use Rialto tokens and components. No custom fonts, colours or gradients.",
  },
  {
    label: "Three to eight items",
    value: "In a list or carousel. Fewer is a sentence. More is a table page.",
  },
  { label: "Survive resizing", value: "Text must reflow at 200% size and at 375px wide." },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Render domain components: a time picker, a guest card, a covers chart.",
    dont: "Fall back to a markdown table for structured data.",
    why: "Components carry formatting, accessibility and actions that markdown loses.",
  },
  {
    do: "Describe each component in its catalog entry in plain words, with limits.",
    dont: "Rely on the model to guess how a component behaves.",
    why: "The catalog description is the only documentation the model reads.",
  },
  {
    do: "Add a component to the allow-list only after it passes the chat catalog test.",
    dont: "Allow every component in the catalog.",
    why: "A smaller menu is cheaper in tokens and harder to misuse.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Keep the generated card read-only, or route writes through a Proposal Card.",
    dont: "Let a generated element save data on its own.",
    why: "Writes need the confirm gate, and a generated element has none.",
  },
  {
    do: "Let the server turn a read result into a Resource Card.",
    dont: "Render the same data twice, as a card and as a generated element.",
    why: "Duplicates waste the user's attention and can disagree.",
  },
  {
    do: "Treat model output as untrusted: props are sanitized before they render.",
    dont: "Pass model-written HTML or URLs straight through.",
    why: "The model can be steered by the content it reads.",
  },
];

export function GenerativeUIPage() {
  return (
    <ComponentPageLayout
      name="Generative UI"
      description="How the agent shows a card, a chart or a picker instead of a paragraph. The model chooses from a fixed menu of Rialto components; the client renders them."
    >
      <Section title="How it works">
        <DataList items={HOW_IT_WORKS} />
        <pre className={styles.code}>
          {`<ChatPanel
  registry={registry}   // maps element types to Rialto components
  ...
/>`}
        </pre>
      </Section>

      <Section title="When to use it">
        <Text variant="body" color="secondary">
          Use a generated element when structure helps: a list to choose from, a number against a
          limit, a time to pick. Use plain text when a sentence answers the question. Use a Resource
          Card for a looked-up record and a Proposal Card for a write.
        </Text>
      </Section>

      <Section title="Card rules">
        <DataList items={CARD_RULES} />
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
              label: "Same bar as the app",
              value:
                "Generated components meet the same contrast, focus and zero-axe rules as every other page.",
            },
            {
              label: "Text alternatives",
              value: "Charts and meters carry a text summary. Do not rely on colour alone.",
            },
            {
              label: "Unknown types",
              value:
                "The placeholder keeps its children, so content is not lost for assistive tech.",
            },
          ]}
        />
      </Section>
    </ComponentPageLayout>
  );
}

import { useState } from "react";
import { ChatHistory, DataList, Text } from "@mattbutlerengineering/rialto";
import type { ChatHistoryConversation } from "@mattbutlerengineering/rialto";
import { ComponentPageLayout, Section } from "../components/ComponentPageLayout";
import { CodeBlock } from "../components/CodeBlock";
import { DoDont } from "../components/DoDont";
import type { DoDontItem } from "../components/DoDont";
import { PropsTable } from "../components/PropsTable";
import styles from "./chat-pages.module.css";

const HOUR = 3_600_000;
const NOW = new Date("2026-12-13T12:00:00Z").getTime();

const THREADS: readonly ChatHistoryConversation[] = [
  { id: "chen", title: "Move the Chen party to 8pm", updatedAt: NOW - 5 * HOUR },
  { id: "patio", title: "Patio closures this week", updatedAt: NOW - HOUR },
  { id: "pastry", title: "Pastry order for Saturday", updatedAt: NOW - 50 * HOUR, pending: true },
];

const BEST_PRACTICES: readonly DoDontItem[] = [
  {
    do: "Show the newest thread first and mark a thread that waits for an answer.",
    dont: "Sort by title or hide a thread that still needs the person.",
    why: "People return to the chat they were just in, or the one left half done.",
  },
  {
    do: "Ask inline, in the row, before a delete.",
    dont: "Delete on the first press, or open a dialog for one row.",
    why: "A chat cannot be undone once it is gone, and the row keeps the person in place.",
  },
  {
    do: "Pass titles as plain text.",
    dont: "Render a title as markdown or HTML.",
    why: "Titles come from chat text, which a guest may have shaped.",
  },
];

const ANTI_PATTERNS: readonly DoDontItem[] = [
  {
    do: "Keep New chat one press away at the top.",
    dont: "Bury it in a menu.",
    why: "Starting fresh is the most common thing people do here.",
  },
  {
    do: "Show a skeleton while loading and an alert with Try again on failure.",
    dont: "Show an empty list while the request is still running.",
    why: "An empty list reads as having no chats at all.",
  },
  {
    do: "Hand the component data and handlers.",
    dont: "Expect it to fetch, store or sync chats itself.",
    why: "It is presentational; the app owns the data and the network.",
  },
];

export function ChatHistoryPage() {
  const [threads, setThreads] = useState<readonly ChatHistoryConversation[]>(THREADS);
  const [activeId, setActiveId] = useState<string | undefined>("patio");
  const [note, setNote] = useState("Open, start or delete a chat.");
  return (
    <ComponentPageLayout
      name="Chat History"
      description="A searchable list of past chat threads, newest first, with resume, New chat and an inline delete question."
    >
      <Section title="Default">
        <div className={styles.cardFrame}>
          <ChatHistory
            aria-label="Chat history, default"
            conversations={threads}
            activeId={activeId}
            now={NOW}
            onOpen={(id) => {
              setActiveId(id);
              setNote(`Opened ${id}`);
            }}
            onNew={() => {
              setActiveId(undefined);
              setNote("Started a new chat");
            }}
            onDelete={(id) => {
              setThreads((current) => current.filter((t) => t.id !== id));
              setNote(`Deleted ${id}`);
            }}
          />
        </div>
        <Text variant="body" color="secondary" role="status">
          {note}
        </Text>
      </Section>

      <Section title="States">
        <div className={styles.cardFrame}>
          <ChatHistory
            conversations={[]}
            onOpen={() => {}}
            onNew={() => {}}
            onDelete={() => {}}
            state="loading"
            aria-label="Chat history, loading"
          />
        </div>
        <div className={styles.cardFrame}>
          <ChatHistory
            conversations={[]}
            onOpen={() => {}}
            onNew={() => {}}
            onDelete={() => {}}
            state="error"
            aria-label="Chat history, error"
            onRetry={() => {}}
          />
        </div>
        <div className={styles.cardFrame}>
          <ChatHistory
            conversations={[]}
            onOpen={() => {}}
            onNew={() => {}}
            onDelete={() => {}}
            aria-label="Chat history, empty"
          />
        </div>
        <Text variant="body" color="secondary">
          Pass <code>announce=&#123;false&#125;</code> when embedding inside a host such as{" "}
          <code>ChatPanel</code> that already owns a single live region.
        </Text>
      </Section>

      <Section title="Usage">
        <Text variant="body" color="secondary">
          Pass the threads and three handlers. <code>onDelete</code> runs only after the person
          confirms the inline question.
        </Text>
        <CodeBlock>
          {`<ChatHistory
  conversations={threads}   // { id, title, updatedAt, pending? }
  activeId={current}
  onOpen={(id) => resume(id)}
  onNew={() => startChat()}
  onDelete={(id) => remove(id)}
  state={isLoading ? "loading" : error ? "error" : "ready"}
  onRetry={reload}
/>`}
        </CodeBlock>
      </Section>

      <Section title="Props">
        <PropsTable component="ChatHistory" />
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
              label: "Focus",
              value: "The list is one tab stop, on the open thread or the first one.",
            },
            {
              label: "Keyboard",
              value:
                "Arrow Up and Down move. Home and End jump. Typing letters jumps to a title that starts with them. Enter opens. Delete asks to delete; Escape keeps the thread.",
            },
            {
              label: "Search",
              value: "Filters titles in any case and announces how many chats match.",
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

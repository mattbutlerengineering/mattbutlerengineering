import { useState, type ReactNode } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { SourceChip } from "../SourceChip/SourceChip.js";
import type { ChatRecordRef, ChatSource } from "./types.js";
import styles from "./ChatPanel.module.css";

/**
 * The small markdown subset a chat model writes in a reply: paragraphs, bullet
 * and numbered lists, bold, italic and inline code. Everything is built as
 * React nodes from plain strings, so HTML in a reply stays text. An unclosed
 * marker (common while a reply is still streaming) is shown as typed.
 *
 * Citations: `[^1]` is the first of the message's `sources`, `[^2]` the second.
 * It becomes a `SourceChip` (a link only for a same-origin or https href). With
 * no matching source it stays as typed.
 */

type Block =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "heading"; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: string[] };

const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
// Bold, inline code, then italic. Italic must hug its words, so "2 * 3" stays text.
const INLINE = /(\*\*[^*\n]+?\*\*|`[^`\n]+`|\[\^\d+\]|\*[^*\s](?:[^*\n]*?[^*\s])?\*)/;

function appendLine(blocks: readonly Block[], line: string): Block[] {
  const last = blocks.at(-1);
  const bullet = BULLET.exec(line);
  const numbered = bullet ? null : NUMBERED.exec(line);
  const item = bullet ?? numbered;
  if (item) {
    const ordered = numbered !== null;
    const text = item[ordered ? 2 : 1] ?? "";
    if (last?.kind === "list" && last.ordered === ordered) {
      return [...blocks.slice(0, -1), { ...last, items: [...last.items, text] }];
    }
    // A blank or nested line splits a numbered list: carry its number across.
    const start = Number(numbered?.[1] ?? 1);
    return [...blocks, { kind: "list", ordered, start, items: [text] }];
  }
  const heading = HEADING.exec(line);
  if (heading) return [...blocks, { kind: "heading", text: heading[1] ?? "" }];
  if (last?.kind === "paragraph") {
    return [...blocks.slice(0, -1), { ...last, lines: [...last.lines, line] }];
  }
  return [...blocks, { kind: "paragraph", lines: [line] }];
}

function toBlocks(text: string): Block[] {
  // A blank line ends the block before it; the empty paragraph marker is dropped after.
  return text
    .split("\n")
    .reduce<Block[]>(
      (blocks, line) =>
        line.trim() === ""
          ? [...blocks, { kind: "paragraph", lines: [] }]
          : appendLine(blocks, line),
      []
    )
    .filter((block) => block.kind !== "paragraph" || block.lines.length > 0);
}

const CITATION = /^\[\^(\d+)\]$/;

function renderInline(
  text: string,
  sources: readonly ChatSource[],
  onHighlightRecord?: (ref: ChatRecordRef | null) => void
): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    const cited = CITATION.exec(part);
    const source = cited ? sources[Number(cited[1]) - 1] : undefined;
    if (cited && source) {
      return (
        <SourceChip
          key={i}
          n={Number(cited[1])}
          label={source.label}
          href={source.href}
          preview={source.preview}
          recordRef={source.kind ? { kind: source.kind, id: source.id } : undefined}
          onHighlightRecord={onHighlightRecord}
        />
      );
    }
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
      return <code key={i}>{part.slice(1, -1)}</code>;
    }
    if (part.length > 2 && part.startsWith("*") && part.endsWith("*") && INLINE.test(part)) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

export interface MessageMarkdownProps {
  text: string;
  /** What `[^N]` citations in `text` point to. */
  sources?: readonly ChatSource[];
  /** Called when a cited `SourceChip` is hovered/focused (`ref`) or left/blurred (`null`). */
  onHighlightRecord?: (ref: ChatRecordRef | null) => void;
}

// Past these a reply is collapsed to a bounded height / a list shows only its first items.
const COLLAPSE_AFTER_CHARS = 1200;
const LIST_PREVIEW_ITEMS = 10;

interface BlockListProps {
  block: Extract<Block, { kind: "list" }>;
  sources: readonly ChatSource[];
  onHighlightRecord?: (ref: ChatRecordRef | null) => void;
}

function BlockList({ block, sources, onHighlightRecord }: BlockListProps) {
  const { messages: t } = useRialtoLocale();
  const [expanded, setExpanded] = useState(false);
  const hidden = block.items.length - LIST_PREVIEW_ITEMS;
  const shown = expanded || hidden <= 0 ? block.items : block.items.slice(0, LIST_PREVIEW_ITEMS);
  const items = shown.map((item, j) => (
    <li key={j}>{renderInline(item, sources, onHighlightRecord)}</li>
  ));
  const List = block.ordered ? "ol" : "ul";
  return (
    <>
      <List start={block.ordered ? block.start : undefined}>{items}</List>
      {hidden > 0 && (
        <button
          type="button"
          className={styles.showMore}
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? t.chatShowLess : t.chatShowMoreItems(hidden)}
        </button>
      )}
    </>
  );
}

export function MessageMarkdown({ text, sources = [], onHighlightRecord }: MessageMarkdownProps) {
  const { messages: t } = useRialtoLocale();
  const [open, setOpen] = useState(false);
  const collapsible = text.length > COLLAPSE_AFTER_CHARS;
  const collapsed = collapsible && !open;
  return (
    <div className={styles.markdownWrap}>
      <div className={styles.markdown} data-collapsed={collapsible ? String(collapsed) : undefined}>
        {toBlocks(text).map((block, i) => {
          if (block.kind === "list") {
            return (
              <BlockList
                key={i}
                block={block}
                sources={sources}
                onHighlightRecord={onHighlightRecord}
              />
            );
          }
          if (block.kind === "heading") {
            // Not a heading element: a reply must not add to the page's outline.
            return (
              <p key={i}>
                <strong>{renderInline(block.text, sources, onHighlightRecord)}</strong>
              </p>
            );
          }
          return <p key={i}>{renderInline(block.lines.join("\n"), sources, onHighlightRecord)}</p>;
        })}
      </div>
      {collapsible && (
        <button
          type="button"
          className={styles.showMore}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t.chatShowLess : t.chatShowMore}
        </button>
      )}
    </div>
  );
}

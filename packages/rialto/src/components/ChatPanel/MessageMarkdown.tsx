import type { ReactNode } from "react";
import styles from "./ChatPanel.module.css";

/**
 * The small markdown subset a chat model writes in a reply: paragraphs, bullet
 * and numbered lists, bold, italic and inline code. Everything is built as
 * React nodes from plain strings, so HTML in a reply stays text. An unclosed
 * marker (common while a reply is still streaming) is shown as typed.
 */

type Block =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "heading"; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: string[] };

const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
// Bold, inline code, then italic. Italic must hug its words, so "2 * 3" stays text.
const INLINE = /(\*\*[^*\n]+?\*\*|`[^`\n]+`|\*[^*\s](?:[^*\n]*?[^*\s])?\*)/;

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

function renderInline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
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
}

export function MessageMarkdown({ text }: MessageMarkdownProps) {
  return (
    <div className={styles.markdown}>
      {toBlocks(text).map((block, i) => {
        if (block.kind === "list") {
          const items = block.items.map((item, j) => <li key={j}>{renderInline(item)}</li>);
          return block.ordered ? (
            <ol key={i} start={block.start}>
              {items}
            </ol>
          ) : (
            <ul key={i}>{items}</ul>
          );
        }
        if (block.kind === "heading") {
          // Not a heading element: a reply must not add to the page's outline.
          return (
            <p key={i}>
              <strong>{renderInline(block.text)}</strong>
            </p>
          );
        }
        return <p key={i}>{renderInline(block.lines.join("\n"))}</p>;
      })}
    </div>
  );
}

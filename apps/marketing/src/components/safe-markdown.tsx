import type { ReactNode } from "react";
import { Text } from "@mattbutlerengineering/rialto";
import styles from "./safe-markdown.module.css";

const ISSUE_URL = "https://github.com/mattbutlerengineering/mattbutlerengineering/issues";

/**
 * The subset of markdown that proposal evidence actually uses: paragraphs,
 * `- ` / `* ` lists, `**bold**`, `*italic*`, `` `code` ``, `[label](url)`, and
 * `#123` issue references. Text is React children, so `<` never becomes HTML.
 * Links are http(s) or a same-site path; anything else stays visible text.
 */

interface TextNode {
  readonly kind: "text";
  readonly text: string;
}
interface CodeNode {
  readonly kind: "code";
  readonly text: string;
}
interface StrongNode {
  readonly kind: "strong";
  readonly children: readonly InlineNode[];
}
interface EmNode {
  readonly kind: "em";
  readonly children: readonly InlineNode[];
}
interface LinkNode {
  readonly kind: "link";
  readonly href: string;
  readonly external: boolean;
  readonly children: readonly InlineNode[];
}
type InlineNode = TextNode | CodeNode | StrongNode | EmNode | LinkNode;

interface ParagraphBlock {
  readonly kind: "paragraph";
  readonly children: readonly InlineNode[];
}
interface ListBlock {
  readonly kind: "list";
  readonly items: readonly (readonly InlineNode[])[];
}
type Block = ParagraphBlock | ListBlock;

const LIST_ITEM = /^ {0,3}[-*] (.*)$/;
const INDENTED = /^[ \t]/;

export function SafeMarkdown({ source }: { readonly source: string }) {
  const blocks = parseBlocks(source);
  if (blocks.length === 0) return null;
  return (
    <>
      {withKeys(blocks, blockLabel).map(({ key, value: block }) =>
        block.kind === "list" ? (
          <ul key={key} className={`${styles.list} ${styles.block}`}>
            {withKeys(block.items, (item) => `item:${plainText(item)}`).map(
              ({ key: itemKey, value: item }) => (
                <li key={itemKey}>
                  <Text as="span" className={styles.item}>
                    {renderInline(item, itemKey)}
                  </Text>
                </li>
              )
            )}
          </ul>
        ) : (
          <Text key={key} className={styles.block}>
            {renderInline(block.children, key)}
          </Text>
        )
      )}
    </>
  );
}

function blockLabel(block: Block): string {
  return block.kind === "list"
    ? `list:${block.items.map((item) => plainText(item)).join("\n")}`
    : `paragraph:${plainText(block.children)}`;
}

function plainText(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case "text":
        case "code":
          return node.text;
        case "strong":
        case "em":
        case "link":
          return plainText(node.children);
        default: {
          const unexpected: never = node;
          return unexpected;
        }
      }
    })
    .join("");
}

function withKeys<T>(items: readonly T[], label: (item: T) => string): { key: string; value: T }[] {
  const seen = new Map<string, number>();
  return items.map((value) => {
    const base = label(value);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base}#${count}`, value };
  });
}

function parseBlocks(source: string): readonly Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: string[] | null = null;

  const flushParagraph = () => {
    const text = paragraph
      .join(" ")
      .replace(/[ \t]+/g, " ")
      .trim();
    paragraph = [];
    if (text.length === 0) return;
    blocks.push({ kind: "paragraph", children: parseInline(text, true) });
  };
  const flushList = () => {
    if (list === null) return;
    const items = list;
    list = null;
    blocks.push({
      kind: "list",
      items: items.map((item) => parseInline(item.trim(), true)),
    });
  };

  for (const line of lines) {
    const item = LIST_ITEM.exec(line);
    if (item !== null) {
      flushParagraph();
      const body = item[1] ?? "";
      list = list === null ? [body] : [...list, body];
      continue;
    }
    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }
    // An indented line under a list item is that item, hard-wrapped.
    if (list !== null && INDENTED.test(line)) {
      list = [...list.slice(0, -1), `${list.at(-1)?.trim()} ${line.trim()}`];
      continue;
    }
    flushList();
    paragraph = [...paragraph, line.trim()];
  }
  flushParagraph();
  flushList();
  return blocks;
}

function parseInline(source: string, allowLinks: boolean): readonly InlineNode[] {
  const nodes: InlineNode[] = [];
  let text = "";
  let index = 0;
  const flush = () => {
    if (text.length === 0) return;
    nodes.push({ kind: "text", text });
    text = "";
  };

  while (index < source.length) {
    const code = readCode(source, index);
    if (code !== null) {
      flush();
      nodes.push({ kind: "code", text: code.text });
      index = code.next;
      continue;
    }
    const strong = readDelimited(source, index, "**");
    if (strong !== null) {
      flush();
      nodes.push({ kind: "strong", children: parseInline(strong.inner, allowLinks) });
      index = strong.next;
      continue;
    }
    const em = readEmphasis(source, index);
    if (em !== null) {
      flush();
      nodes.push({ kind: "em", children: parseInline(em.inner, allowLinks) });
      index = em.next;
      continue;
    }
    if (allowLinks) {
      const link = readLink(source, index);
      if (link !== null) {
        if (link.href === null) {
          text += link.raw;
        } else {
          flush();
          nodes.push({
            kind: "link",
            href: link.href,
            external: link.external,
            children: parseInline(link.inner, false),
          });
        }
        index = link.next;
        continue;
      }
      const issue = readIssue(source, index);
      if (issue !== null) {
        flush();
        nodes.push({
          kind: "link",
          href: `${ISSUE_URL}/${issue.number}`,
          external: true,
          children: [{ kind: "text", text: `#${issue.number}` }],
        });
        index = issue.next;
        continue;
      }
    }
    text += source.charAt(index);
    index += 1;
  }
  flush();
  return nodes;
}

function readCode(source: string, index: number): { text: string; next: number } | null {
  if (source.charAt(index) !== "`") return null;
  const close = source.indexOf("`", index + 1);
  if (close === -1) return null;
  const text = source.slice(index + 1, close);
  if (text.includes("\n")) return null;
  return { text, next: close + 1 };
}

function readDelimited(
  source: string,
  index: number,
  delimiter: string
): { inner: string; next: number } | null {
  if (!source.startsWith(delimiter, index)) return null;
  const start = index + delimiter.length;
  let cursor = start;
  while (cursor < source.length && source.charAt(cursor) !== "\n") {
    if (source.charAt(cursor) === "`") {
      const code = readCode(source, cursor);
      cursor = code === null ? cursor + 1 : code.next;
      continue;
    }
    if (source.startsWith(delimiter, cursor)) {
      const inner = source.slice(start, cursor);
      if (inner.length === 0 || inner.startsWith(" ") || inner.endsWith(" ")) return null;
      return { inner, next: cursor + delimiter.length };
    }
    cursor += 1;
  }
  return null;
}

function readEmphasis(source: string, index: number): { inner: string; next: number } | null {
  if (source.charAt(index) !== "*" || source.startsWith("**", index)) return null;
  const prev = index === 0 ? "" : source.charAt(index - 1);
  if (prev !== "" && /[A-Za-z0-9]/.test(prev)) return null;
  const start = index + 1;
  const first = source.charAt(start);
  if (first === "" || first === " " || first === "\n" || first === "*") return null;
  let cursor = start;
  while (cursor < source.length && source.charAt(cursor) !== "\n") {
    if (source.charAt(cursor) === "`") {
      const code = readCode(source, cursor);
      cursor = code === null ? cursor + 1 : code.next;
      continue;
    }
    if (source.startsWith("**", cursor)) return null;
    if (source.charAt(cursor) === "*") {
      const inner = source.slice(start, cursor);
      if (inner.length === 0 || inner.endsWith(" ")) return null;
      return { inner, next: cursor + 1 };
    }
    cursor += 1;
  }
  return null;
}

function readLink(
  source: string,
  index: number
): { inner: string; href: string | null; external: boolean; raw: string; next: number } | null {
  if (source.charAt(index) !== "[") return null;
  let cursor = index + 1;
  while (cursor < source.length && source.charAt(cursor) !== "\n") {
    if (source.charAt(cursor) === "`") {
      const code = readCode(source, cursor);
      if (code === null) break;
      cursor = code.next;
      continue;
    }
    if (source.charAt(cursor) === "]") break;
    cursor += 1;
  }
  if (source.charAt(cursor) !== "]" || source.charAt(cursor + 1) !== "(") return null;
  const inner = source.slice(index + 1, cursor);
  if (inner.trim().length === 0) return null;
  const url = readDestination(source, cursor + 2);
  if (url === null) return null;
  const next = url.next + 1;
  const safe = safeHref(url.value);
  return {
    inner,
    href: safe?.href ?? null,
    external: safe?.external ?? false,
    raw: source.slice(index, next),
    next,
  };
}

function readDestination(source: string, start: number): { value: string; next: number } | null {
  let depth = 0;
  let cursor = start;
  while (cursor < source.length && source.charAt(cursor) !== "\n") {
    const char = source.charAt(cursor);
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      if (depth === 0) return { value: source.slice(start, cursor), next: cursor };
      depth -= 1;
    }
    cursor += 1;
  }
  return null;
}

function safeHref(raw: string): { href: string; external: boolean } | null {
  const href = raw.trim();
  if (href.length === 0 || /[\s<>"']/.test(href)) return null;
  if (href.startsWith("/") && !href.startsWith("//") && !href.startsWith("/\\")) {
    return { href, external: false };
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "") return null;
  return { href, external: true };
}

function readIssue(source: string, index: number): { number: number; next: number } | null {
  if (source.charAt(index) !== "#") return null;
  const prev = index === 0 ? "" : source.charAt(index - 1);
  if (prev !== "" && !/[\s(/]/.test(prev)) return null;
  let cursor = index + 1;
  if (!/\d/.test(source.charAt(cursor))) return null;
  while (/\d/.test(source.charAt(cursor))) cursor += 1;
  if (/[A-Za-z0-9]/.test(source.charAt(cursor))) return null;
  const number = Number(source.slice(index + 1, cursor));
  if (!Number.isInteger(number) || number <= 0) return null;
  return { number, next: cursor };
}

function renderInline(nodes: readonly InlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.kind) {
      case "text":
        return node.text;
      case "code":
        return (
          <code key={key} className={styles.code}>
            {node.text}
          </code>
        );
      case "strong":
        return (
          <strong key={key} className={styles.strong}>
            {renderInline(node.children, key)}
          </strong>
        );
      case "em":
        return (
          <em key={key} className={styles.em}>
            {renderInline(node.children, key)}
          </em>
        );
      case "link":
        return (
          <a
            key={key}
            href={node.href}
            className={styles.link}
            {...(node.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            {renderInline(node.children, key)}
          </a>
        );
      default: {
        const unexpected: never = node;
        return unexpected;
      }
    }
  });
}

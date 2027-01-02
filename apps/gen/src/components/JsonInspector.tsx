import { useRef, useEffect, useCallback, useState, useMemo, memo, type ReactNode } from "react";
import { Button, EmptyState, IconSwap, Input, Text } from "@mattbutlerengineering/rialto";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard.js";
import { downloadJson } from "../utils/downloadJson.js";
import styles from "./JsonInspector.module.css";

export interface JsonInspectorProps {
  rawLines: string[];
  isStreaming: boolean;
  /** Set when the generation producing these lines failed. Only shown when
   *  there are no lines to fall back on. */
  error?: Error | null;
}

// ---------------------------------------------------------------------------
// Safe React-based syntax highlighting (no innerHTML, no third-party lib)
// ---------------------------------------------------------------------------

/**
 * Start offsets of the case-insensitive, non-overlapping matches of `search` in `text`.
 * Not `toLowerCase()` + `indexOf`: "İ" lowercases to two code units, which shifts every offset.
 */
function findMatches(text: string, search: string): number[] {
  if (!search) return [];
  const literal = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return Array.from(text.matchAll(new RegExp(literal, "giu")), (match) => match.index);
}

/**
 * Wrap the parts of `text` (the slice of a line starting at `offset`) that fall inside a match
 * in <mark> elements. Matches are found on the whole line, so one that spans tokens is marked
 * in each of them (#14672). Returns an array of string and ReactNode fragments.
 */
function wrapMatches(
  text: string,
  offset: number,
  starts: readonly number[],
  length: number,
  keyBase: number
): ReactNode[] {
  const parts: ReactNode[] = [];
  let cursor = 0;

  for (const start of starts) {
    const from = Math.max(start - offset, 0);
    const to = Math.min(start + length - offset, text.length);
    if (from >= to) continue;
    if (from > cursor) {
      parts.push(text.slice(cursor, from));
    }
    parts.push(
      <mark key={`m${keyBase}-${from}`} className={styles.searchMatch}>
        {text.slice(from, to)}
      </mark>
    );
    cursor = to;
  }

  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }

  return parts;
}

/**
 * Tokenize a pretty-printed JSON string into React elements with span wrappers.
 * Uses regex parsing to classify each token — string values, keys, numbers,
 * booleans, nulls, and structural characters.
 *
 * When `search` is provided, matching substrings are wrapped in <mark>.
 *
 * Safe by construction: builds React elements, never uses innerHTML.
 */
function highlightJson(json: string, search: string): ReactNode[] {
  const TOKEN_REGEX =
    /("(?:[^"\\]|\\.)*"(?:\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}[\],:])/g;

  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let keyIndex = 0;
  const starts = findMatches(json, search);
  const wrap = (text: string, offset: number, keyBase: number) =>
    wrapMatches(text, offset, starts, search.length, keyBase);

  let match: RegExpExecArray | null;
  while ((match = TOKEN_REGEX.exec(json)) !== null) {
    if (match.index > lastIndex) {
      const gap = json.slice(lastIndex, match.index);
      parts.push(...wrap(gap, lastIndex, keyIndex++));
    }

    const token = match[0];
    let className: string | undefined;

    if (token.endsWith(":")) {
      className = styles.jsonKey;
    } else if (token.startsWith('"')) {
      className = styles.jsonString;
    } else if (token === "true" || token === "false") {
      className = styles.jsonBoolean;
    } else if (token === "null") {
      className = styles.jsonNull;
    } else if (/^-?\d/.test(token)) {
      className = styles.jsonNumber;
    }

    if (className) {
      // Span, not Text: Text's default element is a <p>, which puts every
      // token on its own line.
      parts.push(
        <Text as="span" key={keyIndex} className={className}>
          {wrap(token, match.index, keyIndex)}
        </Text>
      );
    } else {
      parts.push(...wrap(token, match.index, keyIndex));
    }
    keyIndex++;

    lastIndex = match.index + token.length;
  }

  if (lastIndex < json.length) {
    parts.push(...wrap(json.slice(lastIndex), lastIndex, keyIndex));
  }

  return parts;
}

interface JsonInspectorLineProps {
  line: string;
  search: string;
}

/**
 * Renders a single highlighted line. Memoized on `line` + `search` so a line
 * only re-highlights when its own text or the active search term changes —
 * not on every unrelated parent re-render (e.g. a sibling block's collapse
 * toggle, or a new line streaming in).
 */
function JsonInspectorLineImpl({ line, search }: JsonInspectorLineProps) {
  const highlighted = useMemo(() => highlightJson(line, search), [line, search]);
  return <>{highlighted}</>;
}

const JsonInspectorLine = memo(JsonInspectorLineImpl);

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const EMPTY_COLLAPSED: ReadonlySet<number> = new Set();

/**
 * Right column showing the raw JSONL spec with syntax highlighting.
 * Features: line numbers, search/filter, collapsible blocks, copy feedback.
 * Auto-scrolls during streaming; pauses auto-scroll on manual scroll-up.
 */
export function JsonInspector({ rawLines, isStreaming, error = null }: JsonInspectorProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);
  const specKey = rawLines[0] ?? "";
  const prevSpecKeyRef = useRef(specKey);

  const [search, setSearch] = useState("");
  const [collapsedState, setCollapsedState] = useState<{
    key: string;
    indices: Set<number>;
  }>(() => ({ key: specKey, indices: new Set() }));
  // Reset collapsed block indices during render when the spec changes or clears
  // so A -> empty -> A also starts expanded (no effect lag / set-state-in-effect).
  if (collapsedState.key !== specKey) {
    setCollapsedState({ key: specKey, indices: new Set() });
  }
  const collapsed = collapsedState.key === specKey ? collapsedState.indices : EMPTY_COLLAPSED;
  const { copied, copy } = useCopyToClipboard();

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 10;
    autoScrollRef.current = atBottom;
  }, []);

  useEffect(() => {
    if (prevSpecKeyRef.current !== specKey) {
      prevSpecKeyRef.current = specKey;
      autoScrollRef.current = true;
    }
    if (autoScrollRef.current && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [rawLines.length, specKey]);

  /** Pretty-printed blocks and cumulative line offsets. */
  const blocks = useMemo(() => {
    const result: { pretty: string; startLine: number; lineCount: number }[] = [];
    rawLines.reduce((runningLine, line) => {
      let pretty: string;
      try {
        pretty = JSON.stringify(JSON.parse(line), null, 2);
      } catch {
        pretty = line;
      }
      const lineCount = pretty.split("\n").length;
      result.push({ pretty, startLine: runningLine, lineCount });
      return runningLine + lineCount;
    }, 1);
    return result;
  }, [rawLines]);

  /** Total search match count across all blocks. */
  const matchCount = useMemo(() => {
    if (!search) return 0;
    return blocks.reduce((sum, b) => sum + findMatches(b.pretty, search).length, 0);
  }, [blocks, search]);

  /** One real JSON document: the parsed lines as an array (non-JSON lines stay strings). */
  function buildExport(): unknown[] {
    return rawLines.map((line) => {
      try {
        return JSON.parse(line) as unknown;
      } catch {
        return line;
      }
    });
  }

  function handleCopy() {
    void copy(JSON.stringify(buildExport(), null, 2));
  }

  function handleDownload() {
    downloadJson(buildExport());
  }

  function toggleCollapsed(index: number) {
    setCollapsedState((prev) => {
      const base = prev.key === specKey ? prev.indices : new Set<number>();
      const next = new Set(base);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return { key: specKey, indices: next };
    });
  }

  return (
    <aside className={styles.inspector} aria-label="JSON inspector">
      <div className={styles.toolbar}>
        <Text className={styles.label}>JSON</Text>
        <div className={styles.searchGroup}>
          <Input
            type="text"
            className={styles.searchInput}
            placeholder="Search..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search JSON"
          />
          {search && (
            <Text className={styles.matchCount} aria-live="polite" aria-atomic="true">
              {matchCount} {matchCount === 1 ? "match" : "matches"}
            </Text>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={isStreaming || rawLines.length === 0}
          onClick={handleCopy}
        >
          <IconSwap stateKey={copied ? "copied" : "copy"}>
            <Text as="span" aria-hidden="true">
              {copied ? "✓" : "⧉"}
            </Text>
          </IconSwap>{" "}
          {copied ? "Copied!" : "Copy"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={isStreaming || rawLines.length === 0}
          onClick={handleDownload}
        >
          Download
        </Button>
      </div>

      <div className={styles.scrollArea} ref={scrollContainerRef} onScroll={handleScroll}>
        {rawLines.length === 0 ? (
          <EmptyState
            illustration="gen-json"
            size="sm"
            heading={error ? "Couldn't generate JSON" : isStreaming ? "Generating…" : "No data yet"}
            description={
              error
                ? "Generate a spec again to fill this inspector."
                : "The generated spec will appear here."
            }
          />
        ) : (
          blocks.map((block, i) => {
            const isCollapsed = collapsed.has(i);
            const lines = block.pretty.split("\n");
            const firstLine = lines[0] ?? "";
            const truncated = firstLine.length > 60 ? firstLine.slice(0, 60) + "..." : firstLine;

            return (
              <div key={i} className={styles.block}>
                <Button
                  type="button"
                  className={styles.collapseToggle}
                  onClick={() => toggleCollapsed(i)}
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? "Expand block" : "Collapse block"}
                >
                  <Text className={styles.arrow} aria-hidden="true">
                    {isCollapsed ? "\u25B6" : "\u25BC"}
                  </Text>
                </Button>

                {isCollapsed ? (
                  <div className={styles.collapsedRow}>
                    <Text className={styles.lineNumber}>{block.startLine}</Text>
                    <pre className={styles.pre}>
                      <code className={styles.collapsedCode}>
                        <JsonInspectorLine line={truncated} search={search} />
                        {lines.length > 1 && <Text className={styles.ellipsis}> ...</Text>}
                      </code>
                    </pre>
                  </div>
                ) : (
                  <div className={styles.expandedBlock}>
                    {lines.map((line, li) => (
                      <div key={li} className={styles.lineRow}>
                        <Text className={styles.lineNumber}>{block.startLine + li}</Text>
                        <pre className={styles.pre}>
                          <code>
                            <JsonInspectorLine line={line} search={search} />
                          </code>
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

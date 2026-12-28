/**
 * Removes raw component-call text (`ReservationList(items=[…])`) from streamed
 * chat prose (F36). A model that fails to emit a tool call sometimes writes the
 * call as text; the client would show it literally. Streamed deltas split the
 * name and the arguments anywhere, so the scrubber is stateful: it holds back a
 * trailing CamelCase fragment until it can tell whether `(` follows, and once a
 * call starts it drops text up to the matching close paren.
 */

/** At least two capitalised humps then `(`, e.g. `ReservationList(`. */
const CALL_START = /[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*\(/;
/** Any capitalised word then `(`; checked against the catalog names. */
const CAPITALISED_CALL = /(?<![A-Za-z0-9])[A-Z][A-Za-z0-9]*\(/g;
/**
 * A trailing CamelCase fragment that may still grow into a component name.
 * Plain words ("Hello") are not held, so ordinary text keeps its
 * one-event-per-delta framing; the exception is a trailing word that is a
 * prefix of a catalog name (see `findTail`). A name split before its second
 * hump still leaks unless it is a catalog name.
 */
const NAME_TAIL = /[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*$/;

/** Longest call text held back waiting for its close paren before it is released as prose. */
const MAX_CALL_CHARS = 2000;

export interface ScrubberOptions {
  /** Catalog component names; lets one-hump names such as `Calendar(` match. */
  readonly knownNames?: readonly string[];
}

export interface ComponentCallScrubber {
  push(chunk: string): string;
  /** Step boundary: forget a call cut off mid-step and release any held name fragment. */
  reset(): string;
  flush(): string;
}

export function createComponentCallScrubber(options: ScrubberOptions = {}): ComponentCallScrubber {
  const names = (options.knownNames ?? []).filter((n) => /^[A-Z][A-Za-z0-9]*$/.test(n));
  const known = new Set(names);
  const isNamePrefix = (word: string) => names.some((n) => n.startsWith(word));

  let held = "";
  let depth = 0;
  // Text of the call being dropped; released if the call never closes.
  let callText = "";

  const findStart = (rest: string): { index: number; length: number } | null => {
    const generic = CALL_START.exec(rest);
    let first = generic ? { index: generic.index, length: generic[0].length } : null;
    if (known.size > 0) {
      for (const m of rest.matchAll(CAPITALISED_CALL)) {
        if (!known.has(m[0].slice(0, -1))) continue;
        if (!first || m.index < first.index) first = { index: m.index, length: m[0].length };
        break;
      }
    }
    return first;
  };

  const findTail = (rest: string): RegExpExecArray | null => {
    const tail = NAME_TAIL.exec(rest);
    if (tail) return tail;
    const word = /(?<![A-Za-z0-9])[A-Z][a-z0-9]*$/.exec(rest);
    return word && isNamePrefix(word[0]) ? word : null;
  };

  const drain = (input: string, final: boolean): string => {
    let out = "";
    let rest = input;
    while (rest.length > 0) {
      if (depth > 0) {
        let i = 0;
        for (; i < rest.length && depth > 0 && callText.length + i <= MAX_CALL_CHARS; i += 1) {
          if (rest[i] === "(") depth += 1;
          else if (rest[i] === ")") depth -= 1;
        }
        callText += rest.slice(0, i);
        rest = rest.slice(i);
        if (depth > 0 && callText.length > MAX_CALL_CHARS) {
          // Never closed within the window: it was prose, not a call.
          out += callText;
          callText = "";
          depth = 0;
        } else if (depth === 0) {
          callText = "";
        }
        continue;
      }
      const match = findStart(rest);
      if (match) {
        out += rest.slice(0, match.index);
        depth = 1;
        callText = rest.slice(match.index, match.index + match.length);
        rest = rest.slice(match.index + match.length);
        continue;
      }
      const tail = final ? null : findTail(rest);
      if (tail) {
        out += rest.slice(0, tail.index);
        held = tail[0];
      } else {
        out += rest;
      }
      break;
    }
    return out;
  };

  return {
    push(chunk) {
      const input = held + chunk;
      held = "";
      return drain(input, false);
    },
    reset() {
      const input = held;
      held = "";
      depth = 0;
      callText = "";
      return drain(input, true);
    },
    flush() {
      const input = held;
      held = "";
      const out = drain(input, true);
      const unfinished = depth > 0 ? callText : "";
      depth = 0;
      callText = "";
      return out + unfinished;
    },
  };
}

/** Fewer words than this is a short phrase ("Sure thing.") that may repeat on purpose. */
const MIN_RESTATED_WORDS = 4;
/** Terminal punctuation, optionally followed by closing quotes, brackets or markdown. */
const SENTENCE_END = /[.!?…]["'”’)\]*_~`]*$/;
/** A sentence end closed by a quote or bracket, which may sit mid-sentence (`says "Hurry!" so`). */
const QUOTED_END = /[.!?…][*_~`]*["'”’)\]]["'”’)\]*_~`]*$/;
/** Emphasis, strike and code markers; an underscore inside a word is not one. */
const MARKDOWN_MARKS = /\*+|~~|`+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu;
/** Splits earlier text where the stream would see a boundary. */
const SENTENCE_SPLIT = /(?<=[.!?…]["'”’)\]*_~`]*)\s+|\n+/;

/** A sentence's comparison key: whitespace collapsed, trailing punctuation dropped, lowercased. */
function sentenceKey(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s.!?…:;,]+$/, "")
    .toLowerCase();
}

/** Each sentence is keyed as written and without markdown, so a plain-text repeat matches too. */
function sentenceKeys(text: string): string[] {
  return text
    .split(SENTENCE_SPLIT)
    .flatMap((s) => [sentenceKey(s), sentenceKey(s.replace(MARKDOWN_MARKS, ""))])
    .filter((key) => key.split(" ").length >= MIN_RESTATED_WORDS);
}

export interface RestatementFilter {
  push(chunk: string): string;
  /** Step boundary (a tool call): release any held sentence and remember this step's text. */
  endStep(): string;
  flush(): string;
}

/**
 * Drops a sentence that restates one from an earlier step (F35): after a tool
 * call the model sometimes repeats its pre-tool sentence. Text streams through
 * untouched until the step's first sentence could still be such a restatement;
 * then it is held only while it reads as a prefix of an earlier sentence, and
 * released as soon as it diverges, so ordinary prose keeps its streaming.
 */
export function createRestatementFilter(): RestatementFilter {
  const earlier: string[] = [];
  let stepText = "";
  let sentence = "";
  let released = false;
  let skipSpace = false;
  // The last boundary followed a quote or bracket on this line: a lowercase word continues it.
  let afterQuote = false;
  // Line breaks already shown before a dropped sentence; those after it only top them up.
  let shownBreaks = 0;
  // A later step's leading whitespace, held until the step has visible output.
  let lead = "";

  const restates = (text: string) => {
    const key = sentenceKey(text);
    return key.split(" ").length >= MIN_RESTATED_WORDS && earlier.includes(key);
  };
  const couldRestate = (text: string) => {
    const key = sentenceKey(text);
    return earlier.some((prior) => prior.startsWith(key));
  };

  /** Ends the current sentence; returns its held text unless it was dropped (or already shown). */
  const close = (): string => {
    const dropped = !released && restates(sentence);
    const shown = released || dropped ? "" : sentence;
    skipSpace = dropped; // the space after a dropped sentence goes with it
    afterQuote = QUOTED_END.test(sentence.trimEnd());
    if (dropped) {
      // With nothing shown yet, all the space around the dropped sentence goes too:
      // the caller separates steps itself.
      shownBreaks =
        stepText === "" ? Infinity : (/\s*$/.exec(stepText)?.[0].split("\n").length ?? 1) - 1;
      lead = "";
    }
    sentence = "";
    released = false;
    return shown;
  };

  /** Whitespace after a dropped sentence: only line breaks not yet shown survive. */
  const afterDropped = (c: string): string => {
    if (c !== "\n") return "";
    if (shownBreaks === 0) return c;
    shownBreaks -= 1;
    return "";
  };

  const step = (c: string): string => {
    if (skipSpace && /\s/.test(c)) return afterDropped(c);
    skipSpace = false;
    const atBoundary = c === "\n" || (/\s/.test(c) && SENTENCE_END.test(sentence.trimEnd()));
    if (atBoundary && sentence.trim() !== "") {
      const shown = close();
      if (c === "\n") afterQuote = false;
      return shown + (skipSpace ? afterDropped(c) : c);
    }
    // Space between sentences is not part of the next one, so dropping that one keeps it.
    if (sentence === "" && /\s/.test(c)) {
      if (c === "\n") afterQuote = false;
      return c;
    }
    // A mid-sentence tail is not a sentence, so it can never be dropped as one.
    if (sentence === "" && afterQuote && /\p{Ll}/u.test(c)) released = true;
    sentence += c; // tracked even once released, so its end is seen as a boundary
    if (released) return c;
    if (couldRestate(sentence)) return "";
    released = true;
    return sentence;
  };

  const emit = (out: string): string => {
    stepText += out;
    return out;
  };

  /** `emit` for a later step: nothing goes out until there is something to see. */
  const emitVisible = (out: string): string => {
    if (stepText !== "") return emit(out);
    lead += out;
    if (lead.trim() === "") return "";
    const shown = lead;
    lead = "";
    return emit(shown);
  };

  const endStep = (): string => {
    const closed = close();
    const out = earlier.length === 0 ? emit(closed) : emitVisible(closed);
    earlier.push(...sentenceKeys(stepText));
    stepText = "";
    lead = "";
    skipSpace = false;
    afterQuote = false;
    return out;
  };

  return {
    push(chunk) {
      if (earlier.length === 0) return emit(chunk);
      // Emitted per character: `close` reads what has been shown so far.
      return [...chunk].map((c) => emitVisible(step(c))).join("");
    },
    endStep,
    flush: endStep,
  };
}

export interface StepJoiner {
  /** The text to emit for `chunk`; empty while a new step has nothing visible yet. */
  push(chunk: string): string;
  /** Step boundary (a tool call): the next visible text starts a new paragraph. */
  endStep(): void;
}

/**
 * Joins the text of separate steps with one blank line (F29), counting the line
 * breaks the previous step ended with and replacing the next step's own (#11010).
 */
export function createStepJoiner(): StepJoiner {
  // Trailing whitespace of everything emitted so far.
  let trailing = "";
  let started = false;
  let stepEnded = false;
  // A new step's leading whitespace, held until the step has visible text.
  let lead = "";

  const emit = (out: string): string => {
    const joined = trailing + out;
    trailing = joined.slice(joined.trimEnd().length);
    started = true;
    stepEnded = false;
    return out;
  };

  return {
    push(chunk) {
      if (chunk === "") return "";
      if (!started || !stepEnded) return emit(chunk);
      lead += chunk;
      if (lead.trim() === "") return "";
      // Blank lines go; the first visible line keeps its indentation.
      const body = lead.replace(/^\s*\n/, "");
      lead = "";
      const breaks = trailing.split("\n").length - 1;
      return emit("\n".repeat(Math.max(0, 2 - breaks)) + body);
    },
    endStep() {
      stepEnded = true;
      lead = "";
    },
  };
}

export interface HtmlFormScrubber {
  push(chunk: string): string;
  /** Step boundary: drop an unclosed `<form` block and release any non-form `<` prefix. */
  reset(): string;
  flush(): string;
}

const FORM_OPEN = /<form(?=[\s>/])/i;
const FORM_CLOSE = /<\/form\s*>/i;
const FORM_OPEN_TAG = "<form";

/** Length of the longest suffix of `text` that matches a prefix of `<form` (case-insensitive). */
function trailingFormPrefixLength(text: string): number {
  const max = Math.min(text.length, FORM_OPEN_TAG.length);
  for (let len = max; len >= 1; len -= 1) {
    if (FORM_OPEN_TAG.startsWith(text.slice(-len).toLowerCase())) return len;
  }
  return 0;
}

/**
 * Strips raw HTML `<form ...>...</form>` blocks from streamed chat prose (#13619).
 * A model occasionally hallucinates an HTML confirm form instead of relying on
 * the app's confirm bar; unclosed truncated forms are dropped on reset/flush.
 */
export function createHtmlFormScrubber(): HtmlFormScrubber {
  let held = "";
  let inForm = false;

  const drain = (input: string, final: boolean): string => {
    let out = "";
    let rest = input;
    while (rest.length > 0) {
      if (inForm) {
        const close = FORM_CLOSE.exec(rest);
        if (!close) {
          if (final) inForm = false;
          // Keep tail in case `</form>` is split across chunks.
          held = final ? "" : rest.slice(-16);
          return out;
        }
        rest = rest.slice(close.index + close[0].length);
        inForm = false;
        continue;
      }
      const open = FORM_OPEN.exec(rest);
      if (open) {
        out += rest.slice(0, open.index);
        rest = rest.slice(open.index + open[0].length);
        inForm = true;
        continue;
      }
      if (!final) {
        const prefixLen = trailingFormPrefixLength(rest);
        if (prefixLen > 0) {
          out += rest.slice(0, rest.length - prefixLen);
          held = rest.slice(rest.length - prefixLen);
          return out;
        }
      }
      out += rest;
      break;
    }
    return out;
  };

  return {
    push(chunk) {
      const input = held + chunk;
      held = "";
      return drain(input, false);
    },
    reset() {
      const input = held;
      held = "";
      return drain(input, true);
    },
    flush() {
      const input = held;
      held = "";
      return drain(input, true);
    },
  };
}

export interface JsonElementsScrubber {
  push(chunk: string): string;
  /** Step boundary: drop a truncated `{"elements":[` JSON block and release any unrelated `{` prefix. */
  reset(): string;
  flush(): string;
}

const ELEMENTS_JSON_OPEN = /\{\s*"elements"\s*:\s*\[/;
const ELEMENTS_JSON_COMPACT = '{"elements":[';
const ELEMENTS_JSON_PREFIX_WINDOW = 48;

/** Length of the trailing suffix starting at `{` that could still grow into `{"elements":[`. */
function trailingElementsJsonPrefixLength(text: string): number {
  const start = Math.max(0, text.length - ELEMENTS_JSON_PREFIX_WINDOW);
  for (let i = text.length - 1; i >= start; i -= 1) {
    if (text[i] !== "{") continue;
    const compact = text.slice(i).replace(/\s+/g, "");
    if (compact.length > 0 && ELEMENTS_JSON_COMPACT.startsWith(compact)) {
      return text.length - i;
    }
  }
  return 0;
}

/**
 * Strips raw `{"elements": [...]}` JSON specs from streamed chat prose (#13621).
 * A model occasionally emits a render payload as text after `toolChoice: "none"`
 * or instead of calling `render_component`. Unclosed truncated objects are dropped
 * on reset/flush.
 */
export function createJsonElementsScrubber(): JsonElementsScrubber {
  let held = "";
  let depth = 0;
  let inString = false;
  let escaped = false;

  const drain = (input: string, final: boolean): string => {
    let out = "";
    let rest = input;
    while (rest.length > 0) {
      if (depth > 0) {
        let i = 0;
        for (; i < rest.length && depth > 0; i += 1) {
          const ch = rest[i]!;
          if (inString) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === '"') inString = false;
            continue;
          }
          if (ch === '"') inString = true;
          else if (ch === "{") depth += 1;
          else if (ch === "}") depth -= 1;
        }
        rest = rest.slice(i);
        continue;
      }
      const open = ELEMENTS_JSON_OPEN.exec(rest);
      if (open) {
        out += rest.slice(0, open.index);
        depth = 1;
        inString = false;
        escaped = false;
        rest = rest.slice(open.index + 1);
        continue;
      }
      if (!final) {
        const prefixLen = trailingElementsJsonPrefixLength(rest);
        if (prefixLen > 0) {
          out += rest.slice(0, rest.length - prefixLen);
          held = rest.slice(rest.length - prefixLen);
          return out;
        }
      }
      out += rest;
      break;
    }
    if (final && depth > 0) {
      depth = 0;
      inString = false;
      escaped = false;
    }
    return out;
  };

  return {
    push(chunk) {
      const input = held + chunk;
      held = "";
      return drain(input, false);
    },
    reset() {
      const input = held;
      held = "";
      return drain(input, true);
    },
    flush() {
      const input = held;
      held = "";
      return drain(input, true);
    },
  };
}

export interface ReplyTextFilter {
  push(chunk: string): string;
  /** Step boundary: a call cut off in this step must not swallow the next step's prose. */
  endStep(): string;
  flush(): string;
}

/**
 * Turns one run's streamed model text into the reply staff see: component calls (F36), HTML
 * forms (#13619), JSON specs (#13621) and restated sentences (F35) removed, each step's text on
 * its own paragraph (F29). The chat eval scores text through it too (#14186).
 */
export function createReplyTextFilter(options: ScrubberOptions = {}): ReplyTextFilter {
  const calls = createComponentCallScrubber(options);
  const forms = createHtmlFormScrubber();
  const json = createJsonElementsScrubber();
  const restatements = createRestatementFilter();
  const joiner = createStepJoiner();
  return {
    push: (chunk) => joiner.push(restatements.push(json.push(forms.push(calls.push(chunk))))),
    endStep() {
      const text = joiner.push(
        restatements.push(json.push(forms.push(calls.reset()) + forms.reset()) + json.reset()) +
          restatements.endStep()
      );
      joiner.endStep();
      return text;
    },
    flush: () =>
      joiner.push(
        restatements.push(json.push(forms.push(calls.flush()) + forms.flush()) + json.flush()) +
          restatements.flush()
      ),
  };
}

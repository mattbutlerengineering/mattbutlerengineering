/**
 * Page-level consistency rules (ADR-086, ADR-087), as pure functions over source text.
 * `style-scan.ts` runs them over the app; `page-anatomy.test.ts` holds the allowlist.
 */
export type PageOffender = { readonly rule: string; readonly file: string; readonly line: number };

/** Guest and signed-out surfaces: centred, outside `DashboardLayout`, with their own anatomy. */
const GUEST_SURFACE =
  /(?:^|\/)(?:Invite|ManageSlotAlert|ManageReservation|Proposal|PublicBooking|PublicBookingCheckout|PublicFeedback|PublicMenu|PublicMenus|PublicMenuDocument|SignOut|AuthFailure|Loading|Error)(?:Page)?\.(?:tsx|module\.css)$|^components\/(?:booking-widget|manage-reservation|showcase|golden-hour)\/|^resource-identity\/(?:Concept|Identity)Sheet\.tsx$/;

const PAGE_STYLES = /^(?:pages|components\/availability)\/\w*Pages?\.module\.css$/;

/** `PageHeader`'s h1 is `text-xl`, which `Heading` reaches at size 4; 5 and 6 are smaller. */
const SMALLEST_OVERSIZE = 4;

/** The class names a page stylesheet gives its root element, alone or with a direct child. */
const ROOT_SELECTOR =
  /^\.(?:container|page|root|body|layout)(?:\s*>\s*[^\s>+~]+(?:\s*[+~]\s*[^\s>+~]+)*)?$/;

const CAP = /(?:^|[;\s])(?:max-width|max-inline-size)\s*:/;
const CENTRED = /(?:^|[;\s])margin(?:-inline)?\s*:[^;]*\bauto\b/;

/** Blank out block comments (not `/*` inside a string), keeping newlines so line numbers hold. */
const uncomment = (source: string) =>
  source.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1|\/\*[\s\S]*?\*\//g, (m) =>
    m.startsWith("/*") ? m.replace(/[^\n]/g, " ") : m
  );

const lineAt = (source: string, index: number) => source.slice(0, index).split("\n").length;

/** The `{...}` expression starting at `open`, matched by brace depth. */
function braced(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}" && --depth === 0) return source.slice(open, i + 1);
  }
  return "";
}

function oversizedHeadings(source: string): number[] {
  const found: number[] = [];
  for (const m of source.matchAll(/<(Heading|Text)\b((?:=>|[^>])*)>/g)) {
    const [, tag, props = ""] = m;
    const level = Number(/\blevel=\{(\d)\}/.exec(props)?.[1] ?? 2);
    const size = Number(/\bsize=\{(\d)\}/.exec(props)?.[1] ?? level);
    const bad =
      tag === "Heading"
        ? level > 1 && size <= SMALLEST_OVERSIZE
        : /\bas=\{?"h[2-6]"/.test(props) && /\bvariant="display"/.test(props);
    if (bad) found.push(lineAt(source, m.index));
  }
  return found;
}

/** Blank the text inside string literals, keeping every offset. */
const unquote = (source: string) =>
  source.replace(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g, (_, quote: string, text: string) =>
    [quote, " ".repeat(text.length), quote].join("")
  );

/** Where the statement at `start` ends: its `;`, the block around it, or its function's body. */
function statementEnd(code: string, start: number): number {
  if (code.startsWith("function", start)) {
    const body = code.indexOf("{", code.indexOf(")", start));
    return body + braced(code, body).length;
  }
  let depth = 0;
  for (let i = start; i < code.length; i += 1) {
    if ("{([".includes(code[i]!)) depth += 1;
    if ("})]".includes(code[i]!)) depth -= 1;
    if (depth < 0 || (code[i] === ";" && depth === 0)) return i;
  }
  return code.length;
}

/** A function, a variable, or an assignment that starts a statement. */
const DECLARATION =
  /\bfunction\s+(\w+)|\b(?:const|let|var)\s+(\w+)|(?<=[;{})]\s*)(\w+)\s*=(?![=>{"])/g;

/** Every `aside` expression, plus what this file assigns to or declares for the names in it. */
function asideSources(source: string): string[] {
  const code = unquote(source);
  return [...source.matchAll(/\baside=\{/g)].map((m) => {
    const open = m.index + m[0].length - 1;
    const end = open + braced(code, open).length;
    const names = new Set(code.slice(open, end).match(/\b[A-Za-z_]\w*\b/g));
    const declared = [...code.matchAll(DECLARATION)]
      .filter(([, fn, variable, assigned]) => names.has(fn ?? variable ?? assigned ?? ""))
      .map((d) => source.slice(d.index, statementEnd(code, d.index)));
    return [source.slice(open, end), ...declared].join("\n");
  });
}

function hasBackLink(source: string, copy: Readonly<Record<string, string>>): boolean {
  if (!source.includes("<PageHeader")) return false;
  return asideSources(source).some((aside) =>
    [...aside.matchAll(/\bt\(\s*"([\w.]+)"/g)].some((key) =>
      copy[key[1] ?? ""]?.startsWith("Back to ")
    )
  );
}

export function pageSourceRules(
  file: string,
  raw: string,
  copy: Readonly<Record<string, string>>
): PageOffender[] {
  if (GUEST_SURFACE.test(file)) return [];
  const source = uncomment(raw);
  const header = source.indexOf("<PageHeader");
  const found: PageOffender[] = oversizedHeadings(source).map((line) => ({
    rule: "oversized-subheading",
    file,
    line,
  }));
  if (header >= 0 && !source.includes("<PageBody")) {
    found.push({ rule: "missing-page-body", file, line: lineAt(source, header) });
  }
  if (hasBackLink(source, copy)) found.push({ rule: "header-back-link", file, line: 1 });
  return found;
}

/** A selector list without the arguments of `:not()` and the like, which hold commas of their own. */
function withoutArguments(selectors: string): string {
  const next = selectors.replace(/\([^()]*\)/g, "");
  return next === selectors ? next : withoutArguments(next);
}

export function pageStyleRules(file: string, css: string): PageOffender[] {
  if (!PAGE_STYLES.test(file) || GUEST_SURFACE.test(file)) return [];
  const clean = uncomment(css);
  return [...clean.matchAll(/(?<=^|[{}])([^{}@]+)\{([^{}]*)\}/g)]
    .filter(([, selectors = "", body = ""]) => {
      const root = withoutArguments(selectors)
        .split(",")
        .some((one) => ROOT_SELECTOR.test(one.trim()));
      return root && (CAP.test(body) || CENTRED.test(body));
    })
    .map((m) => ({
      rule: "custom-page-width",
      file,
      line: lineAt(clean, m.index + (m[1] ?? "").search(/\S/)),
    }));
}

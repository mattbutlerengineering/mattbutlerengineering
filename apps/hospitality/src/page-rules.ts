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
        : /\bas="h[2-6]"/.test(props) && /\bvariant="display"/.test(props);
    if (bad) found.push(lineAt(source, m.index));
  }
  return found;
}

function hasBackLink(source: string, copy: Readonly<Record<string, string>>): boolean {
  return [...source.matchAll(/<PageHeader\b[^<]*?\baside=\{/g)].some((m) =>
    [...braced(source, m.index + m[0].length - 1).matchAll(/\bt\(\s*"([\w.]+)"/g)].some((key) =>
      copy[key[1] ?? ""]?.startsWith("Back to ")
    )
  );
}

export function pageSourceRules(
  file: string,
  source: string,
  copy: Readonly<Record<string, string>>
): PageOffender[] {
  if (GUEST_SURFACE.test(file)) return [];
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

export function pageStyleRules(file: string, css: string): PageOffender[] {
  if (!PAGE_STYLES.test(file) || GUEST_SURFACE.test(file)) return [];
  return [...css.matchAll(/(?:^|\})\s*\.(?:container|page|root|body)\s*\{([^}]*)\}/g)]
    .filter((m) =>
      /(?:^|[;\s])(?:max-width|max-inline-size)\s*:|(?:^|[;\s])margin(?:-inline)?\s*:[^;]*\bauto\b/.test(
        m[1] ?? ""
      )
    )
    .map((m) => ({ rule: "custom-page-width", file, line: lineAt(css, m.index) + 1 }));
}

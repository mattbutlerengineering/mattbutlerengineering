# UI-quality rubric — v3

The fixed bar every page in `apps/hospitality`, `apps/marketing` and
`apps/rialto-web` is held to by the daily `mbe-ui-quality` routine. This file is
the prose the judge reads; `rubric.json` beside it is the machine half (tell
ids, detection, default severity, route categories, the calibration pass mark).
`scripts/__tests__/ui-quality-rubric.test.mjs` pins one `###` heading here per
tell there, and the `tells_hash` guard fails CI when a tell changes without the
hash being recomputed.

**Only a human bumps `rubric_version`**, by PR to both files. The routine may
propose a bump through a `meta-improvement` issue; it never edits this file.

## How the judge uses this file

- Answer only with the tell ids below, in the Judge schema (per app,
  `.ui-quality/judged/<app>.json`). A tell id not listed here is dropped and
  counted, never filed.
- Name a **judged** tell only. Mechanical tells are found by
  `detect.mjs mechanical` from the capture manifest; the judge never names them.
- Severity is the tell's `default_severity` in `rubric.json`, whatever the
  judge writes. A judged finding is never P1.
- An image you cannot read is `{ "route": "…", "unjudged": "tool-error" }` —
  never omitted and never `tells: []`, which means _judged clean_.
- Pages under `visual-test` are test harnesses: their bugs still count, their
  taste does not.

## Pairwise preference (calibration and the taste rater)

When you are shown two images, A and B, and asked which is better, you are
not told which came from where. Do not guess; judge the pixels.

- **Judge overall craft and brand identity first.** Which fold looks designed
  by a team with a point of view — a distinct voice, deliberate hierarchy and
  spacing, type and colour that belong together, content that fills the fold
  with purpose — and which looks like a template? That whole-page impression
  decides the verdict.
- **The agent-built tells below are evidence, not a score.** Count a tell only
  when it is the page's dominant impression. One tell on an otherwise
  well-crafted, distinctive page does not lose the pair; several small ones on
  a page with no identity do.
- **A brand-distinct treatment is not a tell.** Stat cards, a dashboard with
  its own palette, atmosphere or typography, a card grid that shows real data
  or the real product: these are the page's identity when they are
  consistently executed. Penalise them only when they are generic filler
  (icon-in-circle plus one empty sentence).
- **Do not penalise what a fold cannot show.** A widget that starts lower on
  the page, a hero with no product shot yet but a clear, specific headline,
  or a promo or announcement banner (especially on an established
  documentation or marketing site) is ordinary composition, not a defect.
  Judge what is there; never mark a side down for what it might hold below.
- **Tie only when you truly cannot separate them.** A visible difference in
  craft or identity is a preference, even a slight one.

## Agent-built face (judged, P2)

The community-enumerated look of a page an agent generated and nobody designed.
Each is judged against a professional team's default, not against taste in
the abstract.

### agent-built/unrequested-dark-theme

**Looks like:** a dark background nobody chose — a black or near-black canvas
in raw colours that ignores the theme, sits on a page whose content gives it no
reason to be dark, or lets text and controls fall below contrast.

**A professional team instead:** makes dark a decision. A deliberate dark scene
(a showcase, a hero, a venue at night) is fine when every colour is a rialto
theme token (`--rialto-surface-*`, the text tokens) and contrast holds: zero axe
violations, `color-contrast` included. Everywhere else the page follows the
theme and honours `prefers-color-scheme`
([ADR-033](../adr/ADR-033-expressive-motion-and-atmosphere-repo-wide.md)).

### agent-built/gradient-background

**Looks like:** a purple-to-blue (or any off-palette) gradient in raw colours
filling a hero, card or whole page — the stock generated-page backdrop, with no
tie to the brand and text that loses contrast where the gradient shifts.

**A professional team instead:** builds gradients, glow and atmosphere from
rialto tokens only, never a raw hex. The gold accent may be used as light
through the existing `--rialto-accent-glow`, `--rialto-shadow-ambient` and
`--rialto-shadow-luminous` tokens. A token-built gradient or glow is not this
tell; it still must keep text contrast across its whole range (zero axe
violations) and leave the eye on the content
([ADR-033](../adr/ADR-033-expressive-motion-and-atmosphere-repo-wide.md)).

### agent-built/icon-card-grid

**Looks like:** a grid of equal cards, each an icon in a tinted circle over a
two-word title and one sentence of filler.

**A professional team instead:** shows the actual product — a screenshot, a
real number, a working example — and lets layout follow the content's shape
rather than a template grid.

### agent-built/inter-headline

**Looks like:** headlines set in Inter (or the system sans) at a large weight,
identical to every generated landing page, with no typographic voice.

**A professional team instead:** uses the design system's display face and type
scale (rialto `--rialto-font-display`, `Heading` levels) so the headline reads
as this product and not a starter template.

### agent-built/gray-card-border

**Looks like:** every container outlined with a 1 px light-gray border and a
faint shadow, boxes inside boxes, the border doing the work spacing should.

**A professional team instead:** groups with spacing and surface elevation
(rialto `--rialto-space-*`, surface tokens), using a rule only where two
regions genuinely need separating.

Not this tell: the outline of a rialto `Card`, or a hospitality panel matching it
([ADR-090](../adr/ADR-090-surfaces-share-one-outline-and-docked-chrome-one-row.md)).

### agent-built/three-feature-card-row

**Looks like:** exactly three side-by-side cards of equal weight — "Fast",
"Secure", "Scalable" — regardless of how many things there are to say.

**A professional team instead:** says as many things as are true, in the order
that matters, and gives the most important one more room than the rest.

### agent-built/generic-hero-copy

**Looks like:** a hero line that could sit on any product — "Build faster with
AI", "The future of X is here", "Everything you need in one place" — with no
noun from this domain in it.

**A professional team instead:** names what the product does for whom in the
product's own vocabulary (tables, covers, reservations, components), specific
enough that it could not be pasted onto a competitor's page.

## Accessibility face — semantic faults axe cannot see (judged, P2)

The CHI EA '26 fault types: pages that pass axe because the attribute exists,
yet fail the person relying on it.

### accessibility/non-descriptive-alt

**Looks like:** `alt="image"`, `alt="logo"`, `alt="photo"`, a filename, or alt
text that describes pixels ("blue rectangle") instead of purpose. axe's
`image-alt` passes all of these.

**A professional team instead:** writes alt text for what the image tells the
reader in context, and marks purely decorative images `alt=""`.

### accessibility/vague-link-purpose

**Looks like:** "click here", "learn more", "read more", "details" — several
identical link texts on one page pointing at different places. axe's
`link-name` passes them because a name exists.

**A professional team instead:** makes each link's text say where it goes
("View the Button component", "Manage your reservation"), or adds an
`aria-label` that does when the visible text must stay short.

### accessibility/heading-content-mismatch

**Looks like:** a heading that does not describe the section under it — a
slogan as an `h2`, headings chosen for size rather than level, a section of
settings under "Overview". axe's `empty-heading` only catches the empty case.

**A professional team instead:** makes every heading an accurate title for its
section and keeps levels in outline order, so the heading list alone is a
usable table of contents.

## Consistency face — one pattern across the app (judged, P2)

The hospitality dashboard has one page pattern, set by
[ADR-046](../adr/ADR-046-every-page-has-one-primary-button-in-its-header.md),
[ADR-049](../adr/ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md)
and [ADR-050](../adr/ADR-050-hospitality-styles-use-tokens-for-every-scale.md).
Judge these three tells on `product-dashboard` routes of `apps/hospitality`
only; on any other app or category they do not apply. Compare the page with
the pattern, not with the other captures. Token and breakpoint drift is not
judged here: `src/style-scales.test.ts` and `src/rialto-token-references.test.ts`
fail CI on it.

### consistency/header-action-drift

**Looks like:** the page's main action is a text link, or sits in a toolbar
below the header, or a bare button floats beside the title with a wrapper of
its own; the header carries a "Back to …" link; two filled primary buttons are
visible at once.

**A professional team instead:** shows exactly one filled primary Button at the
inline end of the page header for the page's main action, other header actions
as secondary or ghost Buttons, and leaves the way back to the breadcrumb
([ADR-046](../adr/ADR-046-every-page-has-one-primary-button-in-its-header.md)).
A page with no main action (a read-only view) shows no primary.

### consistency/page-container-drift

**Looks like:** the page's content is inset further than the title above it
(padding applied twice), is capped to a narrow column that hugs the start edge,
or does not line up with the left edge of the page header the way its sibling
pages do.

**A professional team instead:** lets the layout own page padding, so title and
content share one left edge, and caps width only for prose (`reading`) or
settings forms (`form`), centred or start-aligned the same way on every page
([ADR-049](../adr/ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md)).

### consistency/state-treatment-drift

**Looks like:** a loading state drawn as a spinner on an otherwise blank page, a
failure shown as plain text or an empty-state card where a dismissible error
banner with Retry belongs, an empty list shown as bare text with no empty
state, or "no venue chosen" shown as an alert or a blank page.

**A professional team instead:** shows a skeleton shaped like the page under
the real header while loading, an error banner with Retry for a failed load, a
rialto empty state when there is nothing to list, and the one no-venue empty
state when no venue is chosen
([ADR-049](../adr/ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md)).

## Bugs face (mechanical)

Found by `detect.mjs mechanical` from the capture manifest; listed here so the
judge knows they exist and never names them itself.

### bugs/blank-render

**Looks like:** the page loads but the main landmark has no text and almost
nothing is painted — a white screen, a spinner that never resolves, an error
boundary with no message. **P1.**

**A professional team instead:** renders content, a skeleton, or an actionable
error state on every route, and never ships a route that can paint nothing.

### bugs/unhandled-error

**Looks like:** an uncaught exception (`pageerror`) during load. **P1.**

**A professional team instead:** catches at a boundary, reports to Sentry and
renders a recoverable state; an uncaught error on load is a defect even when
the page looks fine.

### bugs/dead-in-app-link

**Looks like:** a same-origin link whose path matches no route of its app and
is not a redirect or catch-all target — a click that lands on "not found".
**P1.** Ownership follows the edge route table
(`infrastructure/worker/routes-config.json`): a link is checked against the
routes of the app that serves it, which may be a sibling app.

**A professional team instead:** links only to routes that exist, derived from
the router rather than typed by hand.

### bugs/failed-request

**Looks like:** a same-origin request that fails (network error or HTTP ≥ 400)
while the page loads. **P2.**

**A professional team instead:** requests only what the page needs, handles
the failure visibly, and never leaves a broken asset or API call in a shipped
route.

## Accessibility face — the axe floor (mechanical)

Every axe-core violation on the page, all rules and impacts on, with
`color-contrast` included — a full-page audit, not a token test. One tell per
axe impact level.

### accessibility/axe-critical

**Looks like:** an axe violation of impact `critical` — e.g. a form control or
button with no accessible name, an image map with no alt. **P1.**

**A professional team instead:** treats a critical axe violation as a blocker:
the page is unusable for someone relying on assistive technology.

### accessibility/axe-serious

**Looks like:** an axe violation of impact `serious` — e.g. insufficient
colour contrast, a missing document language. **P2.**

**A professional team instead:** fixes it with the design system's tokens
(rialto's contrast-checked palette) rather than a one-off colour.

### accessibility/axe-moderate

**Looks like:** an axe violation of impact `moderate` — e.g. content outside a
landmark, a skipped heading level. **P2.**

**A professional team instead:** keeps pages inside the app shell's landmarks
and headings in outline order.

### accessibility/axe-minor

**Looks like:** an axe violation of impact `minor`. **P2.**

**A professional team instead:** fixes it when the page is next touched; minor
is still a defect, just not an urgent one.

## Motion — reviewer guidance (not judged tells)

A still screenshot cannot show motion, so these are **not** tells in
`rubric.json` and the judge never names them. They are the bar for code review
and for anyone editing UI; the policy is
[`packages/rialto/docs/motion.md`](../../packages/rialto/docs/motion.md). Promoting
any of them to a tell needs a human PR that bumps `rubric_version` and
recomputes `tells_hash`.

- **Animation on a 100+/day action** — command palette, keyboard shortcut,
  typing, tab or filter switch. These are instant or an opacity-only fade.
- **An ambient loop beside a field someone is filling in** — ambient loops are
  allowed anywhere else, and several expressive animations may run together
  ([ADR-033](../adr/ADR-033-expressive-motion-and-atmosphere-repo-wide.md)).
- **A loop longer than 5 seconds with no way to pause it**, or a decorative
  loop that keeps running offscreen (WCAG 2.2.2).
- **Anything that flashes more than three times a second** (WCAG 2.3.1).
- **Scale from below 0.9** — enter from 0.9 or above with opacity.
- **Animating anything but `transform` and `opacity`**, or a literal duration
  in place of a `--rialto-duration-*` token.
- **Motion that carries information reduced motion drops** — reduced motion
  swaps movement for opacity or an instant change, never removes the message.

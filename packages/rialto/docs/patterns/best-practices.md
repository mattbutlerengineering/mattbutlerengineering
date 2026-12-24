# Best practices

Rules that hold across every [pattern](index.md). Token and motion detail stays in `packages/rialto/CLAUDE.md` and [motion.md](../motion.md); this page points at it.

## Composition

- Prefer a system component over custom markup. Look it up in the [decision tree](../decision-tree/index.md) first.
- Extend by composing (wrap, pass slots, use `className` for layout only). Fork only when the component cannot express the need; then file a [contribution RFC](../governance/RFC.md) instead of keeping a private copy.
- One primary action per view. Controls on one row share a size token.
- Use `CopyButton` for copyable identifiers (confirmation codes, share URLs, IDs, contact details, snippets) instead of hand-rolling `IconButton` + `navigator.clipboard`; rely on its inline confirmation, tooltip, and polite live-region announcement instead of adding a redundant `Toast`.

## Tokens

- Spacing, colour, type, radius, shadow and easing come from `--rialto-*` tokens; no hardcoded values.
- Gold is for focus, selection and primary fills, never body text or a flat background.
- Control heights come from the `sm`, `md` and `lg` size tokens; no literal heights in app CSS.

## Accessibility

- Every pattern has a keyboard path, visible focus, an announcement for changes the user did not focus, and a reduced-motion version.
- Overlays return focus to their trigger. Escape closes the top-most overlay only.
- Contrast uses the contrast-checked text tokens; nothing relies on colour alone.
- Audit material: [a11y audit loop](../a11y-audit-loop.md) and the [manual checklist](../manual-a11y-checklist.md).

## Responsive

- Check 375, 768, 1024 and 1440 wide, with 150 rows of stress data.
- Touch widths: controls at least 44px, text at least 12px.
- A time, a name and a status never share one wrapping line on a phone.
- Tablet is a real layout, not a stretched phone.

## Performance

- Lazy-load heavy components (charts, the tape chart) and routes.
- Long lists scroll in the page or a `ScrollArea`; do not render thousands of rows at once.
- Animate only `transform` and `opacity`. Ambient motion pauses offscreen and is off on dense staff screens ([motion policy](../motion.md)).

## Content

- Follow the [content design guide](../content/index.md): one term per concept, message templates, verbs on buttons.
- Plain wording for venue staff mid-service; no jargon, no apologies for the product.

See [anti-patterns](anti-patterns.md) for what to avoid and why.

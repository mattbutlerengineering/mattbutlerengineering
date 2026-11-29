# Restyle batches beyond the signature palette

Planning document for #9718. No component code. Each batch below becomes one
child issue, labelled `ready`, with #9718 as the tracking parent.

## How the list was built

Owner decision (2026-11-28, delegated on #9718): the list comes from an audit
of the exported components against the promoted palette (#9831), not from the
Owner. The signature pass's `docs/rialto-signature-pass-idea` branch was never
pushed, so the audit started from `main`.

Measured on `main` (`packages/rialto/src/components/*/**.module.css` and
`apps/hospitality/src`):

- The promoted remap in `component-tokens.css` reaches five primitives only:
  Button (secondary, ghost), Input, Select, Tabs, and Card via the surface
  scopes. Everything else still reads `--rialto-accent*` gold for hover,
  highlight and focus-adjacent tints, or carries literal `rgb()`/hex colours
  (Badge 10, Button 18, Tag 8, Checkbox 7, Drawer 6, CommandPalette 6,
  WatchLoader 36).
- Usage is the number of non-test hospitality `.tsx` files that mention the
  component name. It is a rough rank (Text and Stack are generic words), used
  only to order batches.

Rules carried from the signature pass:

- Gold keeps primary, focus and selected. Plum is the voice for hover,
  highlight and secondary affordances. Verdigris stays for positive state.
- Before building a new component, confirm no existing Rialto component covers
  it (for example Toggle for Switch).
- Existing brand direction through tokens only. Never below WCAG AA contrast.

## Per-batch acceptance (shared)

1. Only the listed components change. No token value changes outside them.
2. `token-contrast.test.ts` stays green in light and dark.
3. Visual baselines move only for the listed components' stories and the app
   routes that render them. Baselines regenerate through
   `visual-baseline-regen.yml` after the PR merges, never from a local PNG.
4. A `patch` changeset accompanies any change under `packages/rialto/src`.
5. Each PR carries a Storybook before/after for light, dark, tinted and velvet.

## Batches, ordered by hospitality use

### Batch 1: Alert, Banner, Badge, Tag, StatusLED (status and labels)

Hospitality files: Alert 51, Badge 23, Tag 20, StatusLED 7, Banner 4.

- Badge: replace literal `rgb(196 146 42 / …)` and sibling status colours with
  semantic tokens so the status family follows the palette and dark mode.
  Colour meaning (success, warning, danger) does not change.
- Tag: neutral and interactive variants hover to `--rialto-plum-muted`; the
  selected and remove states stay gold and keep their contrast.
- Alert, Banner: neutral/info variants take plum accent; semantic variants
  unchanged.
- StatusLED: literal glow colours move to tokens.

### Batch 2: Checkbox, Toggle, TextArea, SegmentedControl, NumberInput, Autocomplete (form controls)

Hospitality files: Checkbox 15, TextArea 11, SegmentedControl 10, Toggle 6,
NumberInput 1, Autocomplete 1.

- Match the Input remap: caret, selection and hover border to plum.
- Checked and selected states stay gold. Hover and indeterminate tints use
  `--rialto-plum-muted`.
- Literal colours in Checkbox (7), Toggle (3) and NumberInput (4) move to
  tokens.

### Batch 3: Dialog, ConfirmDialog, Drawer, DropdownMenu, Popover (overlays)

Hospitality files: Dialog 22, ConfirmDialog 14, Drawer 11, DropdownMenu 5.

- Menu item highlight and hover use `--rialto-plum-muted` as Select option
  highlight already does.
- Drawer literal colours (6) and Popover (2) move to tokens.
- Overlay surfaces keep elevated background; check velvet band behaviour.

### Batch 4: Table, DatePicker, Calendar, TimePicker, Timeline, Steps, Pagination (data and dates)

Hospitality files: Table 21, DatePicker 14, Calendar 6, Timeline 5,
TimePicker 3, Steps 3, Pagination 1.

- Row hover and header band use plum-muted and tinted surface.
- Today marker plum; selected day stays gold.
- Timeline and Steps: completed stays verdigris, current stays gold, upcoming
  neutral.

### Batch 5: Sidebar, PageHeader, Heading, Breadcrumb, CommandPalette, GlobalNav (navigation and headings)

Hospitality files: PageHeader 37, Heading 30, Sidebar 3, Breadcrumb 1,
CommandPalette 1, GlobalNav 1.

- Nav item hover and active-row tint use plum-muted; active indicator gold.
- Heading and PageHeader: no colour change unless the audit finds a contrast
  miss; they are listed because they are the most seen and need a
  verify-only pass.
- CommandPalette literal colours (6) move to tokens.

## Not batched

Text, Stack, Divider, Skeleton, EmptyState and the decorative family
(WatchLoader, Constellation, DustMotes, Fireflies and similar) carry no
palette-sensitive affordance, or are brand art owned by their own components.
Revisit only if a batch's visual review shows a mismatch.

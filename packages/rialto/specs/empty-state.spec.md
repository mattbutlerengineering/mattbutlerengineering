# EmptyState

**Import:** `import { EmptyState } from "@mattbutlerengineering/rialto"`
**Category:** Feedback

## Anatomy

```
EmptyState (div)
+-- illustration slot (div, aria-hidden) -- registered SVG for this page or feature
+-- heading (Heading) -- what is empty
+-- description (p, optional) -- one sentence of reason or next step
+-- action slot (div, optional) -- typically a Button
+-- secondaryAction slot (div, optional) -- help or guide link
```

A complete empty state names `illustration`, `heading`, and either `action` or `description` (ADR-109).

## When to Use

- When a list, table, or content area has zero items to display
- After a search or filter returns no results
- When a feature has no data yet (first-use empty state)
- When the work is done, the load failed with no content, or the person may not see the region

## States

| State            | Description                      | Prop/Trigger           |
| ---------------- | -------------------------------- | ---------------------- |
| First use        | Never had data                   | `kind="first-use"`     |
| No results       | Search or filters hid rows       | `kind="no-results"`    |
| Cleared          | The work is done                 | `kind="cleared"`       |
| Error            | The record or route cannot show  | `kind="error"`         |
| No permission    | The person may not see this      | `kind="no-permission"` |
| Flat (default)   | No surface elevation             | `variant="flat"`       |
| Elevated         | Card-like elevated surface       | `variant="elevated"`   |
| Medium (default) | Standard illustration + spacing  | `size="md"`            |
| Small            | Reduced illustration and spacing | `size="sm"`            |

## Design Tokens Used

| Token                       | Purpose                     |
| --------------------------- | --------------------------- |
| `--rialto-surface-elevated` | Elevated variant background |
| `--rialto-text-primary`     | Heading text color          |
| `--rialto-text-secondary`   | Description text color      |
| `--rialto-space-*`          | Padding and gaps            |
| `--rialto-duration-scene`   | Illustration bob and sway   |

## Props

> See `registry.json` for authoritative prop types.

| Prop              | Type                   | Default              | Required | Description                                                 |
| ----------------- | ---------------------- | -------------------- | -------- | ----------------------------------------------------------- |
| `illustration`    | `EmptyIllustrationId`  | `undefined`          | Yes      | Registered drawing for this page or feature                 |
| `heading`         | `string`               | `undefined`          | Yes      | Primary message text (use `heading`, NOT `title`)           |
| `description`     | `string`               | `undefined`          | No       | Secondary explanatory text                                  |
| `icon`            | `ReactNode`            | Default illustration | No       | Custom icon rendered above the heading                      |
| `action`          | `ReactNode`            | `undefined`          | No       | Action slot — typically a `Button`                          |
| `secondaryAction` | `ReactNode`            | `undefined`          | No       | Optional help or guide link                                 |
| `kind`            | `EmptyStateKind`       | `"first-use"`        | No       | first-use, no-results, cleared, error, or no-permission     |
| `variant`         | `"flat" \| "elevated"` | `"flat"`             | No       | Surface variant                                             |
| `size`            | `"sm" \| "md"`         | `"md"`               | No       | Controls illustration size, spacing, and typography         |
| `headingLevel`    | `HeadingLevel`         | `2`                  | No       | Semantic heading level of the heading                       |
| `announce`        | `boolean`              | `undefined`          | No       | Opt-in polite live region, for a filter that empties a list |

## Accessibility

**Keyboard:** Not interactive by itself. Action slot content (e.g. Button) handles its own keyboard interaction.
**Screen reader:** Heading and description carry the meaning. The illustration is `aria-hidden`.

## Composition Examples

```tsx
<EmptyState
  illustration="search"
  kind="no-results"
  heading="No results found"
  description="Try adjusting your filters."
  action={<Button>Clear filters</Button>}
/>

<EmptyState
  illustration="reservations"
  heading="No reservations yet"
  description="New bookings for this day will appear here."
  action={<Button>Add reservation</Button>}
/>
```

# Input

One line of text with label, hint and error.

## When to use

Free text, numbers you do not step, emails, search. Several lines: [TextArea](TextArea.md). A fixed list: [Select](Select.md). A stepper: NumberInput. Compose with [forms](../patterns/forms.md).

## Content

Noun-phrase label, no colon; placeholder is an example value, never the label; one-sentence hint ([component text](../content/component-text.md)).

## States

Default, hover, focus, disabled (`disabledReason` shows why, in a tooltip, and needs `disabled`), error (`error` plus hint text as the message), required (marker) or optional (`showOptional`). Loading and empty do not apply.

## Accessibility

- Needs a name: `label`, or `aria-label` / `aria-labelledby`. Lint rule `mbe-local/require-accessible-field-label` enforces it.
- `error` sets `aria-invalid` and swaps the hint for an error message with `role="alert"` linked by `aria-describedby`; the hint otherwise uses a polite status region (`useField`).
- The required marker is `aria-hidden`; the input itself carries `required`.
- Start and end icons are `aria-hidden`.
- Height: `sm`/`md`/`lg` read `--rialto-control-{sm,md,lg}-height` (ADR-107). Default is `md` (40px).
- Touch: 44px minimum block size under `(pointer: coarse)` (ADR-054).
- Keyboard and focus: native.

## Consistency

Control height tokens are shared with Button (ADR-107). Icons sit at the start (search, lock) or end (clear, unit). The hint and error share one slot, so the error replaces the hint; write the error as the fix.

## Do and don't

| Do                                                         | Don't                                     |
| ---------------------------------------------------------- | ----------------------------------------- |
| `<Input label="Email" error hint="Enter a valid email" />` | Placeholder as the only label             |
| `<Input aria-label="Search" startIcon={<Search />} />`     | `error` without a hint saying what to fix |

## Gaps

None found.

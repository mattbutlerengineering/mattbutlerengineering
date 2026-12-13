# TextArea

Several lines of text with label, hint, error and an optional counter.

## When to use

Notes, messages, descriptions. One line: [Input](Input.md). Compose with [forms](../patterns/forms.md).

## Content

Same as [Input](Input.md). With `maxLength` the counter text comes from the component; do not write your own.

## States

Default, focus, disabled (`disabledReason`), error, over the limit, auto-resize (`autoResize`). Required or optional as Input.

## Accessibility

- Needs a name: `label`, `aria-label` or `aria-labelledby` (same lint rule as Input).
- `maxLength` is a soft limit: past it the field sets `aria-invalid` and the counter reports it. It is counted in UTF-16 units unless `countGraphemes` is set.
- The visible `n/max` counter is plain text. Its announcement goes through an always-mounted polite status region, which is emptied while `error` is set so it does not compete with the error `role="alert"` message.
- Touch: no 44px rule found in its CSS (it is multi-line, so rows give height).

## Consistency

Same hint and error slots, markers and disabled reason as Input. Use `rows` or `autoResize`, not fixed heights.

## Do and don't

| Do                                                      | Don't                            |
| ------------------------------------------------------- | -------------------------------- |
| `<TextArea label="Notes" autoResize maxLength={200} />` | A hand-written "120/200" counter |
| `<TextArea label="Notes" error hint="Add a note" />`    | `error` with no hint             |

## Gaps

None found.

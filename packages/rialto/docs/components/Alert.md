# Alert

Inline message about one area of a page, such as a form or a card.

## When to use

Feedback tied to a place: a failed save above a form, a warning on a section. Page-wide notice: [Banner](Banner.md). A passing confirmation: toast. Blocking question: [ConfirmDialog](ConfirmDialog.md). See [feedback](../patterns/feedback.md) and [feedback routing](../quick-reference/feedback-routing.md).

## Content

`title` states the situation in six words or fewer, the body gives the next step ([component text](../content/component-text.md)). Say what happened in words; the icon and colour are extra.

## States

Variants `info` (default), `success`, `warning`, `error`. Optional dismiss (`dismissible`, `onDismiss` runs after the exit animation) and `actions`. Loading and empty do not apply.

## Accessibility

- `error` and `warning` render `role="alert"` (assertive); `info` and `success` render `role="status"` (polite). Mounting the Alert is what announces it, so render it when the message exists.
- Variant icons are `aria-hidden`; meaning rides on the title and body text.
- Dismiss is a button: Enter or Space. After dismissing, focus moves to the next focusable control, else the previous one.
- Keep a dismissible Alert for messages the user can safely ignore; do not make a blocking error dismissible.

## Consistency

Use the variant that matches severity, not the colour you want. `onDismiss` without `dismissible` does nothing. Actions go in `actions`, as small Buttons. Hospitality has 55 files using Alert and about 66 single-line `<Alert>` uses without a `title`; a title is optional, but an error without one is thin.

## Do and don't

| Do                                                                      | Don't                                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------------------- |
| `<Alert variant="error" title="Payment failed">Check the card.</Alert>` | `variant="info"` for an error because it is calmer            |
| Mount it when the message exists                                        | Pre-mount an empty Alert and fill it later (may not announce) |

## Gaps

None found.

Decision: [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) sets how loading, success and failure show.

# Banner

A full-width, page-level message at the top of a view.

## When to use

System status or an announcement that applies to the whole page, one per page. A message about one section or form: [Alert](Alert.md). See [feedback](../patterns/feedback.md).

## Content

Title-free: one sentence of the situation and the next step in `action`. Under 6 words for the lead ([component text](../content/component-text.md)).

## States

Variants `info`, `warning`, `error`, `accent`. Optional dismiss and `action`. Loading and empty do not apply.

## Accessibility

- `error` and `warning` use `role="alert"`; `info` and `accent` use `role="status"`.
- Icon is `aria-hidden`. The dismiss button has a localized `aria-label`; Enter or Space dismiss, and focus moves to the next focusable control, else the previous one.
- Colour is not the only cue: the text states the situation.

## Consistency

Same dismiss behaviour as Alert. Variant set differs: `accent` instead of `success`. `onDismiss` without `dismissible` is inert. Hospitality uses Banner in 4 files.

## Do and don't

| Do                                                                      | Don't                          |
| ----------------------------------------------------------------------- | ------------------------------ |
| `<Banner variant="warning" action={<Button size="sm">Update</Button>}>` | A Banner inside a card or form |
| One Banner at the top of the page                                       | Several stacked Banners        |

## Gaps

- "One per page" is still guidance only. A dev-only `console.warn` fires when more than one Banner is mounted; nothing enforces it in production.

Decision: [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) sets how loading, success and failure show.

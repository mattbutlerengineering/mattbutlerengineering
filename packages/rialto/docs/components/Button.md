# Button

Runs an action. Navigation that changes the URL is a link, not a Button.

## When to use

One primary Button per view or dialog footer for the main action; `secondary` (the default) for others; `ghost` for low-emphasis actions. Icon only: [IconButton](IconButton.md). Choosing between components: [decision tree](../decision-tree/index.md).

## Content

Verb first, three words or fewer, per [component text](../content/component-text.md). Dialog buttons repeat the action, never `OK`.

## States

Default, hover, focus, pressed (tap scale, skipped under reduced motion), disabled, loading (`isLoading`: spinner, `aria-disabled`, focus stays, optional `loadingText`). Error and empty do not apply.

## Accessibility

- Native `<button>`, `type="button"` unless you pass one.
- `isLoading` sets `aria-busy` and `aria-disabled`, not native `disabled`, even if you also pass `disabled`: a focused button keeps focus. Click, Enter and Space do nothing and its form is not submitted. The spinner is `aria-hidden`.
- A native `disabled` button that is not loading leaves the tab order. To keep it focusable, pass `aria-disabled="true"`; it still fires `onClick`, so guard the handler yourself (`Button.aria-disabled.test.ts`).
- Touch: every size has a 44px minimum block size under `(pointer: coarse)` (ADR-054, `Button.touch-target.test.ts`).
- Reduced motion: the press animation is off.
- Name: the visible text. Do not set `aria-label` that differs from it.

## Consistency

Sizes `sm`, `md`, `lg` match field heights 32 / 40 / 48 (ADR-108); variants `primary`, `secondary`, `ghost`. There is no destructive variant: a destructive action opens a [ConfirmDialog](ConfirmDialog.md) with `variant="destructive"` and the Button that opens it stays `secondary`. Do not wrap a Button in another clickable element.

## Do and don't

| Do                                                          | Don't                                            |
| ----------------------------------------------------------- | ------------------------------------------------ |
| `<Button variant="primary">Save changes</Button>`           | Two `primary` Buttons side by side               |
| `<Button isLoading loadingText="Saving">Save</Button>`      | `disabled` plus a spinner you draw yourself      |
| `<Button aria-disabled="true" onClick={guard}>Pay</Button>` | Rely on `disabled` when you need the reason read |

## Gaps

- Loading is announced only by `aria-busy` unless the caller opts in with `announce`, which puts the label in a polite live region ("Saving", then the restored label). Off by default so every button is not a live region; no hospitality surface sets it yet.

Decision: [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) sets how loading, success and failure show.

# Toast

A brief message that confirms a result and leaves by itself.

## When to use

A quick result that needs no follow-up, such as a save or a send. A message that must stay or be acted on: [Alert](Alert.md), [Banner](Banner.md) or [Dialog](Dialog.md). See the [decision tree](../decision-tree/index.md) and [feedback](../patterns/feedback.md).

## Content

One sentence, past tense, 60 characters or fewer ([component text](../content/component-text.md); wording in [message templates](../content/message-templates.md)). `title` is required; `description` is optional. A toast never carries the only copy of an error: mirror it where the user can re-read it.

## States

Variants `default`, `success`, `error`, `accent`. `default` shows no icon. `duration` is in milliseconds: it defaults to 4000, and `0` keeps the toast until it is dismissed. While a duration runs, a countdown bar shrinks along the bottom edge. Loading and empty do not apply.

## Accessibility

- `ToastProvider` always mounts two live regions inside a `role="region"` labelled with the localized "Notifications" name. Every variant except `error` goes to the polite region (`aria-live="polite"`); `error` goes to the assertive one.
- Each toast has a dismiss button with a localized `aria-label`. Enter or Space dismisses. A new toast takes no focus. After a dismiss from the keyboard, focus moves to the next toast's dismiss button, else the previous one, else back to where it was before it entered the region.
- An optional `action` (`{ label, onClick }`, for example Undo) renders as a button before the dismiss button. Invoking it runs `onClick` and dismisses the toast.
- Under reduced motion the toast fades with no movement. The countdown bar still runs.
- Colour is not the only cue: `success`, `error` and `accent` carry an icon, and the text states the result.

## Consistency

`placement` is `bottom-end` (default) or `top-end`; use `top-end` when the bottom edge holds the primary action. Toasts stack from that corner and are full width at 480px and below. The provider is mounted once at the app root and toasts are raised with `useToast()`, which throws outside the provider.

## Do and don't

| Do                                                          | Don't                                      |
| ----------------------------------------------------------- | ------------------------------------------ |
| `toast({ title: "Reservation moved", variant: "success" })` | A toast as the only copy of an error       |
| `useToast()` under the one `ToastProvider`                  | A second provider or a hand-built toast    |
| An `action` for a short undo                                | A required next step behind a toast action |

## Gaps

- The auto-dismiss timer does not pause on hover or keyboard focus, so a toast can leave while a user is reading it or reaching its action.
- `error` toasts auto-dismiss after the same 4000 ms unless the caller passes a longer `duration`.

Decision: [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) sets how loading, success and failure show.

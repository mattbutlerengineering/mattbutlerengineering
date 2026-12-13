# ContextChip

A chip in the chat composer that names the screen the agent can see, with a button to stop sharing it.

## When to use

When `ChatPanel` is given `contextLabel`, it shows this above the composer. Use it alone only to explain what a request will include. A removable filter or tag: [Tag](Tag.md). It never sends anything itself; the parent owns `active` and must leave the screen out of the next request when it is off (`ChatPanel` does this with `screenContext`).

## Content

`label` names the record the way staff do, with its number and time ("Reservation #123 · Fri 7pm"). Not a route, an id or a table name. Long labels are cut with an ellipsis; keep them under about 40 characters ([component text](../content/component-text.md)).

## States

Shared (the label and an ✕ button) and not shared (label struck through, "Not shared with the agent", and a "Use this screen" button). Hover and focus on the button.

## Accessibility

- A `role="group"` named "What the agent can see".
- One `<button>` for both states, so keyboard focus stays on it when it is pressed. Shared: its name is "Stop using this screen" (the ✕ is `aria-hidden`). Not shared: its name is its text, "Use this screen".
- The state is written, never colour alone: the strike-through is paired with "Not shared with the agent".
- The button text is 12px; its hit area is extended to 44px by a pseudo-element.
- No live region and no motion. The panel's one status region is untouched.

## Consistency

Gold muted fill with a round radius, matching [AgentLabel](AgentLabel.md) and Tag. Strings come from the locale dictionary.

## Do and don't

| Do                                                      | Don't                                         |
| ------------------------------------------------------- | --------------------------------------------- |
| Name the record in staff words                          | Show an id or route                           |
| Leave the screen out of the request once it is removed  | Hide the chip and keep sending the screen     |
| Put venue-wide fields in `requestContext`, not the chip | Drop the venue because the record was removed |

## Gaps

- A removed screen is remembered per label only; navigating away and back to the same label keeps it removed.

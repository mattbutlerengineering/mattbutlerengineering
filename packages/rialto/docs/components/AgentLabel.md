# AgentLabel

A small "AI" badge that marks what the agent wrote and, on request, says what it did and which data it used.

## When to use

On a record or card the agent created or changed, so staff can tell it from their own work. A status that changes (`Confirmed`): [Badge](Badge.md). A hint with no detail: Tooltip. Give it `did` or `dataUsed`; with neither it is plain text, because a button that opens an empty panel is a trap.

## Content

`did` is one sentence in the past tense ("Moved the party to table 4"). `dataUsed` is a short list of nouns staff recognise ("Floor plan"), not tool names. The closing line "Check these results before you rely on them." is built in and always shown with content ([component text](../content/component-text.md)).

## States

With content: a button badge (default, hover, focus, open). Without: a static badge. The panel is a Popover, so placement and viewport clamping come from there.

## Accessibility

- With content it is a `<button>` in the tab order with `aria-haspopup="dialog"` and `aria-expanded`; Enter and Space open it, Escape closes it and returns focus to the badge (through Popover's `useReturnFocus`).
- Accessible name is "AI: what the agent did" (the visible "AI" is part of it). Without content it has no role and no name beyond its text.
- The badge is 12px text; its hit area is extended to 44px by a pseudo-element, so neighbours must leave room.
- Reduced motion: the panel's entrance goes through `useMotionPreset`, so it is a fade only.
- No live region: opening is a user action, so nothing is announced.

## Consistency

Gold accent muted fill, sharp radius and `--rialto-text-xs`, matching Badge `accent`. Strings come from the locale dictionary; `label` overrides only the badge text.

## Do and don't

| Do                                                           | Don't                                     |
| ------------------------------------------------------------ | ----------------------------------------- |
| Put it on every agent-written record and card                | Put it on staff-written work              |
| Say what changed and which data fed it                       | Fill `did` with tool names or ids         |
| Leave `did` and `dataUsed` off when there is nothing to tell | Render an empty popover                   |
| Keep the verify line                                         | Use it as a trust seal ("verified by AI") |

## Gaps

- No batch variant: a list of many agent rows repeats one badge per row.

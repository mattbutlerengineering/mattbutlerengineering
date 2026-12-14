# Timeline

A vertical list of events in order, each with a status.

## When to use

Past and upcoming events in sequence: a booking's history, an order's progress. Steps the user completes themselves: [Steps](Steps.md) or [Wizard](Wizard.md). A live feed of agent work: [AgentActivity](AgentActivity.md). See the [decision tree](../decision-tree/index.md).

## Content

`title` is a short past-tense or present-tense phrase, for example "Table assigned". `description` adds one detail line. `timestamp` is pre-formatted text such as "7:30 pm"; the component does not format dates. See [component text](../content/component-text.md).

## States

Each event is `completed`, `active`, `upcoming` (the default) or `error`, shown by node style and colour. No hover, focus, loading or empty state; with no `events` it renders an empty list.

## Accessibility

- Root is `role="list"` named by the localized "timeline" text; each event is `role="listitem"`.
- Status is not announced: it is carried by node colour and style only. Put the state in the `title` or `description` when it matters ("Payment failed").
- The connector line is `aria-hidden`.
- Keyboard, focus, announcements: none. It is not interactive.

## Consistency

- Order events oldest first, one direction per screen.
- Use `error` sparingly, for the one event that needs attention, and say why in `description`.
- `compact` for side panels; leave default in main content.

## Do and don't

| Do                                    | Don't                      |
| ------------------------------------- | -------------------------- |
| Name the state in the text for errors | Rely on node colour alone  |
| Pass a formatted `timestamp`          | Pass a raw ISO string      |
| Keep one `active` event               | Mark several events active |

## Gaps

- No status text for assistive tech; colour only.
- Events are keyed by index.

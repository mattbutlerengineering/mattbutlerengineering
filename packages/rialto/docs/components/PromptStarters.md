# PromptStarters

Cards on an empty chat that show what to ask, built from what is on record.

## When to use

A chat has no messages yet and the venue's data can suggest real first questions. Next steps after a reply: [FollowUpChips](FollowUpChips.md). A clarifying question from the agent: [ChoiceCard](ChoiceCard.md). See the [decision tree](../decision-tree/index.md).

## Content

`label` names the ask in the venue's nouns (`Tonight's covers`). `description` says what comes back, in one line. `prompt` is the exact text sent; it defaults to `label` ([content guide](../content/index.md)). Build starters from the open record (tonight's bookings, free tables), never a fixed script that ignores what the venue has. A bare string is a label-only card.

## States

Default, hover, focus. No disabled or loading state: render nothing (the component returns nothing for an empty list) until starters exist, and hide the group once the conversation starts.

## Accessibility

- A `role="group"` named by the locale string `promptStarters`.
- Each card is a native button: Tab moves between cards, Enter and Space send.
- The icon is `aria-hidden`; the label carries the name.
- Touch target at least 44px; text at least 12px.
- Fades in only when motion is allowed; silent under `prefers-reduced-motion`.

## Consistency

Tokens only, logical properties. Cards use the elevated surface and `--rialto-border` like the chat's other controls. ChatPanel renders this when its `suggestions` hold a `Starter` object.

## Do and don't

| Do                                                            | Don't                                   |
| ------------------------------------------------------------- | --------------------------------------- |
| `{ label: "Tonight's covers", description: "Who is booked" }` | "Ask me anything" as a card             |
| Build from what the venue has on record                       | Show the same fixed list to every venue |

## Gaps

None found.

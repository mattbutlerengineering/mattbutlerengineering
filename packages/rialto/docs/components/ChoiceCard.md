# ChoiceCard

One clarifying question from the agent, with listed answers, an Other field and Skip.

## When to use

The agent cannot proceed without a detail and the answers are few. Ask one question at a time. Free text with no listed answers: the composer. Next steps after a reply: [FollowUpChips](FollowUpChips.md). A write to confirm: ProposalCard. See the [decision tree](../decision-tree/index.md).

## Content

`prompt` is a short question in the venue's words. Each `label` is what the person reads and what is sent as their turn (`Dinner`). Set `multi` only when several answers can be true together; the card then says so. Add `allowOther` when the list may not cover the case ([content guide](../content/index.md)).

## States

Send answer is disabled until an answer is chosen, or Other has text. Choosing Other shows a text field. Skip is always available.

## Accessibility

- A native `fieldset` whose `legend` is the question: radios for one answer, checkboxes for several.
- Arrow keys move between radios; Space toggles a checkbox; Enter in the Other field sends.
- The Other field has its own accessible name from the locale (`choiceOtherInput`).
- Touch target at least 44px for every row and button; text at least 12px.
- Fades in only when motion is allowed; silent under `prefers-reduced-motion`.

## Consistency

Tokens only, logical properties. The answer returns as `ChoiceAnswer` with `text` ready to send as the next user turn. ChatPanel shows one card at a time for the NDJSON `question` event and sends Skip as a turn.

## Do and don't

| Do                                         | Don't                                      |
| ------------------------------------------ | ------------------------------------------ |
| Ask one question, with two to five answers | Stack several cards at once                |
| Offer Skip and Other                       | Trap the person in a list that misses them |

## Gaps

None found.

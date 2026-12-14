# FollowUpChips

One to three next steps offered under the latest reply; a tap sends the text.

## When to use

After an assistant reply that has an obvious next move. Starters on an empty chat: [PromptStarters](PromptStarters.md). A question the agent needs answered: [ChoiceCard](ChoiceCard.md). See the [decision tree](../decision-tree/index.md).

## Content

Each chip is a complete request the person could have typed (`Move them to 8pm`), in their words, not a label for a menu ([content guide](../content/index.md)). At most three show; blanks and repeats are dropped. Offer none rather than filler.

## States

Default, hover, focus. Renders nothing for an empty list. The host removes the chips when the next message is sent.

## Accessibility

- A `role="group"` named by the locale string `followUpChips`.
- Each chip is a native button: Tab moves between chips, Enter and Space send.
- Touch target at least 44px; text at least 12px.
- Fades in only when motion is allowed; silent under `prefers-reduced-motion`.
- Not a live region: the reply is announced by the chat log, the chips are found by Tab.

## Consistency

Same chip look as the chat's other controls; tokens only. ChatPanel shows them for the NDJSON `suggestions` event, under the latest reply only.

## Do and don't

| Do                                            | Don't                                   |
| --------------------------------------------- | --------------------------------------- |
| Offer one to three concrete next steps        | Offer a row of five generic questions   |
| Write each as a request in the person's voice | Label chips like menu items ("Options") |

## Gaps

None found.

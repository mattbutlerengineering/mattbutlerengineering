# Component text

Length limits are for the default (en-US) text. Leave room for 40% expansion in other locales. When text exceeds its limit, truncate with an ellipsis and `data-truncate`, and keep the full text available (tooltip or accessible name).

| Component      | Rule                                                                                | Limit         | Example                     |
| -------------- | ----------------------------------------------------------------------------------- | ------------- | --------------------------- |
| Button         | Verb first, then the object when the verb alone is vague. No "Please", no full stop | 3 words       | `Add guest`                 |
| Link           | Names the destination; never "click here" or "learn more"                           | 5 words       | `View today's reservations` |
| Label          | Noun phrase, sentence case, no colon                                                | 3 words       | `Party size`                |
| Placeholder    | An example value, never the label or an instruction                                 | 25 characters | `Maria Lopez`               |
| Helper text    | One sentence of what is needed, shown before the error                              | 80 characters | `Include the country code`  |
| Tooltip        | Names or explains an icon; no essential information, never a link                   | 60 characters | `Move reservation`          |
| Badge          | One word from the [vocabulary](vocabulary.md) status words                          | 1 to 2 words  | `Confirmed`                 |
| Tab            | Noun, parallel with its siblings                                                    | 2 words       | `Reservations`              |
| Menu item      | Verb first for actions, noun for navigation                                         | 3 words       | `Move reservation`          |
| Table header   | Noun, singular unit in brackets only if the data needs it                           | 2 words       | `Party`                     |
| Toast          | One sentence, past tense result, no action that is required                         | 60 characters | `Reservation moved`         |
| Banner / Alert | Title states the situation; body gives the next step                                | title 6 words | `Payments are paused`       |
| Dialog title   | Question or action that matches the button that opens it                            | 6 words       | `Cancel this reservation?`  |

## Buttons in dialogs

The confirming button repeats the action (`Cancel reservation`), never `OK` or `Yes`. The dismiss button is `Close` for read-only content, `Keep reservation` for a destructive confirmation, `Discard` only when unsaved edits would be thrown away.

See also the [decision tree](../decision-tree/index.md) for which component to use.

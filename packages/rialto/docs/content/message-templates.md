# Message templates

Fill the slots; do not add others. Routing to a component is in [feedback routing](../quick-reference/feedback-routing.md).

| Kind                | Template                                                                       | Example                                                                                            |
| ------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Error               | What happened. Why, if known. How to fix it.                                   | `Couldn't save the reservation. The table was just taken. Pick another table.`                     |
| Warning             | What may go wrong. What to do.                                                 | `This move conflicts with another reservation. Choose another time.`                               |
| Success             | What was done, past tense.                                                     | `Reservation confirmed`                                                                            |
| Loading             | Present participle plus the noun.                                              | `Loading reservations`                                                                             |
| Empty state         | What belongs here. The next step as a button.                                  | `No reservations yet. Add a reservation.`                                                          |
| Permission denied   | What is off limits. Who can change it.                                         | `You can't edit shifts. Ask a manager for access.`                                                 |
| Destructive confirm | Title: the action as a question. Body: the consequence. Buttons: action, keep. | `Cancel this reservation?` / `The guest will be told.` / `Cancel reservation` / `Keep reservation` |
| Offline             | What stopped. What still works. What happens on reconnect.                     | `You're offline. You can view today's reservations. Changes sync when you reconnect.`              |

## Rules

- Error text never shows a raw code, stack trace or id; log them and offer a copyable reference instead.
- Never ask the user to try again without a cause when one is known.
- A toast never carries the only copy of an error; mirror it where the user can re-read it.
- Announce changes through a live region ([accessibility](accessibility.md)); messages live in the locale dictionary ([localization](localization.md)).

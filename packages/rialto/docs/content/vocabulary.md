# Vocabulary

One canonical term per concept. The data is [vocabulary.json](vocabulary.json); this page is the human view. A test fails when a banned synonym appears in an en-US dictionary string.

| Term        | Meaning                                            | Never write             |
| ----------- | -------------------------------------------------- | ----------------------- |
| reservation | A guest's claim on a table at a time               | booking, appointment    |
| walk-in     | A party that arrives without a reservation         | walkin, walk in         |
| party size  | The number of guests in one reservation            | pax, head count         |
| cover       | One seated guest, in staff reports and totals only | pax                     |
| guest       | A person who dines                                 | customer, patron, diner |
| table       | A physical table, or a row on the tape chart       | seatings                |
| shift       | A named service period such as Lunch or Dinner     | session                 |
| No Show     | A confirmed guest who did not arrive               | noshow, no-show         |

## Status words

Reservation status words come from `reservationStatus` in `src/i18n/messages.ts`, resolved by `normalizeReservationStatus` in `booking-vocabulary.ts`. Do not invent others.

`Pending`, `Confirmed`, `Cancelled`, `Completed`, `No Show`, `Seated`.

## Guest risk words

`Trusted`, `Standard`, `Risky`, from `guestRisk` in the same dictionary.

## Verbs for the same-looking jobs

| Job                                        | Verb    |
| ------------------------------------------ | ------- |
| End a reservation                          | Cancel  |
| Dismiss a dialog without changing anything | Close   |
| Throw away unsaved edits                   | Discard |
| Remove a record for good                   | Delete  |
| Keep edits                                 | Save    |

Adding a term: add it to `vocabulary.json` with its banned synonyms and a row here, in one change.

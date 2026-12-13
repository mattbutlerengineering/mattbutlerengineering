# Style rules

| Topic             | Rule                                                                                                                    | Do                     | Don't                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------- | ---------------------- |
| Case              | Sentence case for headings, buttons, labels, tabs, menus. Status words follow the dictionary                            | `Move reservation`     | `Move Reservation`     |
| Punctuation       | No full stop on labels, buttons, titles or single-sentence helper text. Full stops in messages of two sentences or more | `Add a guest`          | `Add a guest.`         |
| Contractions      | Allowed and preferred in running text                                                                                   | `Couldn't load`        | `Could not load`       |
| Numbers           | Digits for all counts; a space between number and unit                                                                  | `4 guests`, `90 min`   | `four guests`, `90min` |
| Dates             | Short month name, no leading zero, via locale formatting                                                                | `Oct 16`               | `10/16/2026`, `16-10`  |
| Times             | The locale's clock, never a hand-built 24-hour string in a 12-hour locale                                               | `7:30 PM`              | `19:30`                |
| Currency          | Locale currency formatting with the venue's currency code                                                               | `$42.00`               | `42 dollars`           |
| Party size        | `Party of 4` in a row; `4 guests` in a sentence                                                                         | `Party of 4`           | `4 pax`, `4 covers`    |
| Units             | Full word in prose, symbol in dense data                                                                                | `90 minutes`, `90 min` | `90 mins.`             |
| Abbreviations     | Avoid; spell out on first use unless the venue uses it daily                                                            | `Reservation`          | `Res.`                 |
| Inclusive wording | No gendered defaults, no idioms, no ableist metaphors ("blind", "crazy")                                                | `Unavailable`          | `Blacklisted`          |

Format dates, times, numbers and currency through `Intl` or the locale dictionary. See [localization](localization.md).

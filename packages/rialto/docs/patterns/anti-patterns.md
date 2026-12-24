# Anti-patterns

| Anti-pattern                                      | Why it hurts                                                           | Instead                                                                    |
| ------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `Are you sure?` with `OK` and `Cancel`            | People cannot tell which button does what                              | [Destructive confirmation](destructive-confirmation.md)                    |
| Confirm dialogs for reversible actions            | Teaches click-through, slows fast work                                 | Do it and offer `Undo` in a `Toast`                                        |
| A toast as the only copy of an error              | It vanishes before it can be read                                      | `Alert` beside what failed ([feedback](feedback.md))                       |
| Showing errors before the first submit            | Scolds people who have not finished                                    | Validate on submit, then on blur ([forms](forms.md))                       |
| Placeholder as the label                          | Disappears on typing; fails accessibility                              | A visible label                                                            |
| Hand-rolled `h1` to `h6`                          | Breaks the outline and the type scale                                  | `Heading` with `level` and `size`                                          |
| Hardcoded colours, spacing or easing              | Cannot follow themes or vibes                                          | `--rialto-*` tokens                                                        |
| Hand-built reduced-motion fallback                | Drifts from the system rule                                            | `useMotionPreset()`                                                        |
| Meaning carried by colour or an icon alone        | Invisible to many users                                                | Add the word                                                               |
| A page-wide spinner for a region                  | Blocks unrelated work and shifts layout                                | `Skeleton` in the region's shape                                           |
| Two filled buttons side by side                   | No clear primary action                                                | One primary, the rest secondary or ghost                                   |
| Clearing a form after a server error              | Loses the person's work                                                | Keep values; show the error                                                |
| Ambient loops beside a field being filled in      | Distracts and can fail WCAG 2.2.2                                      | Static version on staff screens                                            |
| Concatenated strings (`"Moved " + name`)          | Cannot be translated                                                   | One message with placeholders ([localization](../content/localization.md)) |
| Hand-rolling `IconButton` + `navigator.clipboard` | Inconsistent icons, missing error state and screen-reader confirmation | `CopyButton` ([CopyButton](../components/CopyButton.md))                   |

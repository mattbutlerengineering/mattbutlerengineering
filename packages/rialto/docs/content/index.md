# Content design guide

Every string in a venue-facing or guest-facing screen is clear, consistent and accessible. Read this before writing UI text; read the [component decision tree](../decision-tree/index.md) first if you are still choosing a component, and the [pattern guide](../patterns/index.md) for how components combine.

| Page                                      | Covers                                                                 |
| ----------------------------------------- | ---------------------------------------------------------------------- |
| [Voice and tone](voice-and-tone.md)       | Who we sound like, and how tone shifts by moment                       |
| [Style rules](style-rules.md)             | Case, punctuation, numbers, dates, times, currency, inclusive language |
| [Vocabulary](vocabulary.md)               | One term per concept, with banned synonyms                             |
| [Component text](component-text.md)       | Labels, buttons, links, helper text, tooltips, badges, tabs, and so on |
| [Message templates](message-templates.md) | Error, warning, success, loading, empty, denied, destructive, offline  |
| [Accessibility of text](accessibility.md) | Reading level, link text, accessible names, announcements              |
| [Localization readiness](localization.md) | No concatenation, plurals, expansion, locale formatting                |

## One source of truth

- Vocabulary lives in [vocabulary.json](vocabulary.json). Status and risk words are the ones in `src/i18n/messages.ts` that `booking-vocabulary.ts` resolves; the JSON copies them and a test pins the copy.
- The check `scripts/content-guide.test.ts` fails when an en-US dictionary string uses a banned term. It reads string literals only, so it stays quiet about comments and identifiers.

## Content checklist (also in the PR template)

- [ ] Each term matches the [vocabulary](vocabulary.md); no banned synonym.
- [ ] Buttons say the verb and object; one verb per job (Cancel, Close and Discard are different jobs).
- [ ] Errors say what happened, why, and how to fix it.
- [ ] No string is built by concatenating pieces; plurals and dates go through the locale.
- [ ] No meaning rides on colour or an icon alone; accessible names contain the visible label.

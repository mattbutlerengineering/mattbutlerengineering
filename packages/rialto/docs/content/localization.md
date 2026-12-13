# Localization readiness

Rialto's own strings come from one typed dictionary ([ADR-028](../../../../docs/adr/ADR-028-rialto-localization-through-context.md); see the Localization section of `packages/rialto/CLAUDE.md`). Write app text so it can move into a dictionary without a rewrite.

- **No string concatenation.** `"Moved " + name + " to " + table` cannot be reordered by a translator. Use one message with placeholders, as a function of its inputs (`partyOf(count)`).
- **Plurals belong to the locale.** Pass the count into the message; each locale encodes its own rule (French uses the singular for 0 and 1). Never write `${n} guest${n === 1 ? "" : "s"}` in app code.
- **No gender assumptions.** Do not branch grammar on a guest's gender; rephrase.
- **Leave room.** Text can grow 40% or more. No fixed widths on labels, and buttons wrap or truncate with the full text available.
- **Format with the locale.** Dates, times, numbers and currency go through `Intl` with the active locale. See `displayClockTime` in `booking-vocabulary.ts`.
- **One sentence, one string.** Do not split a sentence across elements to style a word; use rich-text slots.
- **Keys carry context.** Name keys for the place and meaning (`tapeChart.moveDialogTitle`), not the English text.
- **Lint and tests.** `mbe-local/no-literal-ui-strings` catches literals in rialto JSX; per-family `*-locale.test.tsx` render under es-MX and fr-CA. Strings in variables and return values are out of the lint's sight, so review them by hand.

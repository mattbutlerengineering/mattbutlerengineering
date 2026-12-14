---
"@mattbutlerengineering/rialto": patch
---

Add ChatHistory, a searchable list of past chat threads with resume, New chat, an inline delete confirm and loading, empty and error states. Props-driven and presentational; keyboard is one tab stop with arrows, Home/End, typeahead, Enter and Delete, with the Delete key described to screen readers once on the list (#12051). The es-MX and fr-CA locale size budgets rise (3.25 to 3.41 kB, 3.45 to 3.63 kB) for the 15 new message keys, the measured minimum: 3.41 and 3.62 kB brotlied.

---
"@mattbutlerengineering/rialto": patch
---

Add ChatHistory, a searchable list of past chat threads with resume, New chat, an inline delete confirm and loading, empty and error states. Props-driven and presentational; keyboard is one tab stop with arrows, Home/End, typeahead, Enter and Delete (#12051). The es-MX and fr-CA locale size budgets rise by 0.15 kB each (3.25 to 3.4 kB, 3.45 to 3.6 kB) for the 14 new message keys; measured 3.39 and 3.6 kB brotlied.

# Accessibility of text

- **Reading level**: aim for grade 8 or lower. Short sentences, common words, one idea per sentence.
- **Link text**: names the destination or action out of context. No "click here", "learn more", "here". The daily `accessibility/vague-link-purpose` check files these.
- **Accessible names match visible labels**: the accessible name contains the visible text, in the same order (WCAG 2.5.3 Label in Name). An icon button gets a name that says the action, such as `Move reservation`.
- **Not by colour or icon alone**: a status needs its word. A Badge shows `Cancelled` in text as well as its error tone.
- **Alternative text**: says what the image means here. Decorative images use `alt=""`.
- **Headings**: each titles its section; levels stay in outline order.
- **Announcements**: changes the user did not trigger by focus (saved, moved, loaded) go through a polite live region with a full sentence (`Reservation moved to table 12`). Errors that block use an assertive region and move focus to the first problem.
- **Language**: set `lang` on text in another language; do not mix languages in one string.
- **Avoid**: all-caps strings (read letter by letter by some readers), ASCII art, and emoji as meaning.

See [component text](component-text.md) for per-component limits and [localization](localization.md) for how announcement strings are stored.

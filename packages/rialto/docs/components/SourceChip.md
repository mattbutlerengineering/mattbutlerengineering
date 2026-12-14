# SourceChip

A numbered inline citation that opens the venue record behind a claim in a chat reply.

## When to use

Beside a claim the assistant made from a venue record (`Avery booked for four[1]`), so the reader can check it. A status or count with no destination: [Badge](Badge.md). A navigation link in running copy: a plain link.

## Content

The `label` names the record in the venue's own words ("Reservation for Avery Chen"), as in the [content guide](../content/index.md). It is the chip's accessible name, so never "record" or "link".

## States

A link when `href` is a same-origin relative path or an https URL. Otherwise a plain chip with no link and no focus stop, still named for the record. Hover lifts the background; focus draws the focus ring.

## Accessibility

- A link chip is an `<a>`; its name is "Source N: label" from visually hidden text, and the visible number is `aria-hidden`.
- Keyboard: Tab to focus, Enter opens the record.
- A plain chip is a `<span>` with the same hidden name; it is not focusable.
- The touch target is 44px through a pseudo-element, though the chip reads small inside a sentence.
- Never colour alone: the number is the cue.
- No motion beyond a colour change, and none under reduced motion.

## Consistency

`MessageMarkdown` builds these from `[^N]` tokens against `ChatMessage.sources` (`[^1]` is the first source). A token with no matching source stays as typed. A `javascript:`, `data:`, `http:` or protocol-relative `href` is never made a link.

## Do and don't

| Do                                             | Don't                                        |
| ---------------------------------------------- | -------------------------------------------- |
| Put the chip right after the claim it supports | Group every chip at the end of the reply     |
| Name the record: "Reservation for Avery Chen"  | Label it "Source" or "Link"                  |
| Link to the venue's own record                 | Link to an outside page the venue can't edit |

## Gaps

- The server does not send `sources` yet; the wire shape is read from a `sources` event or a `sources` field on a `text` line (a server task will be filed).

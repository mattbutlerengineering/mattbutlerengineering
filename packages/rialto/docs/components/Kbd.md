# Kbd

A keyboard key drawn as a key cap, and `Shortcut` for a combination such as Command plus K.

## When to use

Telling staff which key does something: a hint in a menu item, a tooltip or a help list. Not for buttons or links, and not for decoration. A longer how-to belongs in text, with the key inline. See the [decision tree](../decision-tree/index.md).

## Content

`Kbd` takes one key as a string: `Esc`, `Enter`, `K`. `Shortcut` takes `keys`, an array in press order, and puts a `+` between them. Use the key name staff see on their keyboard; spell out `Ctrl`, use the symbol on Mac only when the shortcut is Mac-specific ([component text](../content/component-text.md)).

## States

Default only. It is not interactive, so there is no hover, focus, disabled, loading, error or empty state.

## Accessibility

- Renders a native `<kbd>`, which screen readers treat as text. No role or ARIA is added.
- `Shortcut` renders each key as `<kbd>` and a visible `+` between them; the `+` is read aloud, so "Ctrl plus K" is heard.
- Symbol keys such as the Command glyph may read oddly; add the word nearby when it matters.
- No focus stop or keyboard map; it only describes keys.
- Touch target, reduced motion, announcements: none.

## Consistency

- Use `Shortcut` for combinations, never `Kbd` with a `+` typed inside.
- Show the shortcut beside the action it triggers, in the same place on every screen.
- Only document a shortcut that is bound. A hint for a key that does nothing is worse than none.

## Do and don't

| Do                                  | Don't                               |
| ----------------------------------- | ----------------------------------- |
| `<Shortcut keys={["Ctrl", "K"]} />` | `<Kbd>Ctrl+K</Kbd>`                 |
| One key per `Kbd`                   | Put a sentence in a `Kbd`           |
| Match the shortcut that is bound    | Show a hint for an unbound key      |
| Name the action beside the keys     | Leave a lone shortcut with no label |

## Gaps

- `Kbd` children are a string, so no icons or mixed content.
- No platform switch between Ctrl and Command.

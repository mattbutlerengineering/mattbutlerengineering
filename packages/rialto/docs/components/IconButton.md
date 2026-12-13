# IconButton

A [Button](Button.md) that shows only an icon.

## When to use

Dense toolbars and rows where a label would not fit and the icon is conventional (close, delete, more). If the action is unclear without text, use a Button with text. Menu of several actions: [DropdownMenu](DropdownMenu.md).

## Content

`aria-label` is the action, verb first, such as `Delete reservation` ([accessibility of text](../content/accessibility.md)). No visible text.

## States

As Button: default, hover, focus, pressed, disabled, loading (it spreads Button props).

## Accessibility

- `aria-label` is required by the type, so an icon-only control always has a name.
- Everything in [Button](Button.md) applies, since it renders one.
- Touch: every size is at least a 44px square under `(pointer: coarse)` (ADR-054). On a mouse, sizes are 28, 36 and 44.
- The icon is passed as children and not marked `aria-hidden` by IconButton; pass an icon with `aria-hidden` so the name is not read twice.

## Consistency

Default variant is `ghost` (Button's is `secondary`). Same sizes as Button. Use a lucide icon at the size the CSS expects; do not add text beside it.

## Do and don't

| Do                                                     | Don't                                     |
| ------------------------------------------------------ | ----------------------------------------- |
| `<IconButton icon={<Trash2 />} aria-label="Delete" />` | An IconButton with a vague name like `Go` |
| One icon per action, the same icon on every screen     | Two icons for the same action             |

## Gaps

- No `aria-hidden` is applied to the icon for you.
- No tooltip is built in, so sighted mouse users get no name on hover. Wrap it in a Tooltip if the icon is not obvious.

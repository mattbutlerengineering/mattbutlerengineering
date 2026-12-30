# Avatar

A round picture of a guest or staff member, with initials or a person icon when there is no picture.

## When to use

Showing who someone is beside their name: a guest card, a booking row, a staff list. Do not use it as the only identity cue; keep the name next to it. A count or a tag: [Badge](Badge.md) or [Tag](Tag.md). A live state alone: [StatusLED](StatusLED.md). See the [decision tree](../decision-tree/index.md).

## Content

Pass `name` so initials work: the first letter of the first two words, uppercased. `alt` overrides the name for the accessible label; leave it out when the name is already shown beside the avatar's own label. `title` defaults to `name` so hovering reveals the full name; pass `title` to override it or `title=""` to suppress it. Keep `src` to a square photo ([component text](../content/component-text.md)).

## States

Image, initials, and a generic person icon, in that order of preference. A `src` that fails to load falls back to initials, then the icon. `status` adds a recessed LED: `online`, `busy` and `away` pulse, `offline` does not. Sizes `sm`, `md` (default), `lg`, `xl`. The caller supplies loading; there is no skeleton.

## Accessibility

- When showing an image, the native `<img>` carries `alt` from `alt`, else `name`. When showing initials or the fallback icon, that element carries `role="img"` and `aria-label` from `alt`, else `name` (an unlabeled fallback icon stays `aria-hidden`). The outer wrapper carries no roleless `aria-label`, and any status LED stays a sibling `role="img"`.
- The status LED has `role="img"` and its label is the status word, so `online` is announced.
- The status is also shown by a colour dot; the word is the non-colour cue for screen readers only. Sighted users rely on colour, so say the state in text nearby when it matters.
- `AvatarGroup` wraps the stack in `role="group"` named by the member names (or `aria-label` when the caller passes one). DOM order matches the visual left-to-right order.
- Not interactive: no focus stop or keyboard map. Wrap it in a button or link when it should be clickable.
- Reduced motion: the `splitflap` image swap snaps straight to the new image.
- Touch target and announcements: none; `splitflap` flaps are `aria-hidden`.

## Consistency

- One shape: always a circle. Pick the size from context and keep it the same down a list.
- Use `transition="splitflap"` only when the identity itself switches; leave the default `fade` otherwise.
- Do not recolour the disc or the initials; the engraved look is the brand.

## Do and don't

| Do                                                 | Don't                                           |
| -------------------------------------------------- | ----------------------------------------------- |
| `name="Maria Lopez"` so a missing photo shows `ML` | Pass `src` alone and get the generic icon       |
| Keep the name in text beside the avatar            | Rely on the avatar as the only name             |
| Wrap in a button when it opens a profile           | Put `onClick` expectations on the avatar itself |
| Show `status` only when it is live data            | Use `online` as decoration                      |

## Gaps

None found.

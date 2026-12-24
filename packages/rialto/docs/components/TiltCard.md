# TiltCard

Physical ISO/IEC 7810 ID-1 (`1.586:1`) card primitive with cursor-tracked 3D spring tilt, pointer-angle specular glare, multi-layer `preserve-3d` faces, and a 180° flip choreography.

## When to use

Use as the composable base for physical card representations such as `PaymentCard` and `LoyaltyCard`. For general layout containers or grouped content panels, use `Card`.

## Content

Supply a concise `aria-label` naming the card (for example, `"Member card"`). When `back` is provided, the flip toggle button reads localized labels from `RialtoMessages.tiltCard` unless overridden via `flipToBackLabel` / `flipToFrontLabel`.

## States

Supports front/back flipped state (`flipped` controlled or `defaultFlipped` uncontrolled), fine-pointer hover glare/tilt (`tilt`), disabled tilt under `prefers-reduced-motion`, and high-contrast `forced-colors` borders.

## Accessibility

- Role and ARIA contract: `role="group"` on the root element; hidden face carries both `aria-hidden="true"` and `inert` so concealed controls cannot receive focus or pointer interaction; flip toggle button uses `type="button"` and `aria-pressed`.
- Keyboard map: `Enter` / `Space` on the flip toggle button flips between front and back faces.
- Focus management: the flip button sits outside the rotating container so focus remains visible on both faces.
- Accessible name: pass `aria-label` naming the card.
- Non-colour cues: face orientation and `aria-pressed` state indicate which side is shown.
- Touch target: visual 28px circle with an expanded hit area pseudo-element.
- Reduced motion: reads `useMotionPreset().reduced` to disable tilt and collapse the flip transition to instant.
- Announcements: button `aria-label` switches between flip-to-back and flip-to-front wording.

## Consistency

Uses ISO/IEC 7810 ID-1 (`1.586 / 1`) aspect ratio, `--rialto-radius-soft`, `--rialto-shadow-md` / `--rialto-shadow-luminous`, `--rialto-duration-*`, `--rialto-ease-precision`, and logical positioning properties (`inset-block-start`, `inset-inline-end`).

## Do and don't

| Do                                                           | Don't                                              |
| ------------------------------------------------------------ | -------------------------------------------------- |
| Compose `PaymentCard` and `LoyaltyCard` on top of `TiltCard` | Use `TiltCard` for routine content panels or forms |
| Let `TiltCard` mark the concealed face `inert` when flipped  | Hardcode flip button text outside `RialtoMessages` |

## Gaps

None found.

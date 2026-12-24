# LoyaltyCard

Venue-themed 3D interactive loyalty card built on `TiltCard` with procedural geometric background meshes, venue monogram fallback, member stats, and a back-of-card member ID, deterministic pass-code placeholder, and perks summary.

## When to use

Use for guest membership passes, dining club summaries, and venue-branded loyalty previews. For payment or deposit-hold details, use `PaymentCard`.

## Content

Provide `venueName` and `memberName`. Keep `tier` short and `perks` limited to concise single-line bullets. Built-in labels come from `RialtoMessages.loyaltyCard` and `visitCount`.

## States

Supports four procedural background patterns (`"guilloche"`, `"arch"`, `"lattice"`, `"contour"`), front/back flip state, automatic logo-to-monogram fallback when `logoUrl` is absent or errors, reduced-motion static poses, and `forced-colors` high-contrast borders.

## Accessibility

- Role and ARIA contract: inherits `role="group"` and flip button `aria-pressed` semantics from `TiltCard`; decorative logo images use `alt=""`; pass-code SVG uses `role="img"` with a localized label.
- Keyboard map: `Enter` / `Space` on the flip toggle button switches between front and back faces.
- Focus management: focus remains on the external flip toggle button across flips.
- Accessible name: defaults to `RialtoMessages.loyaltyCard.regionLabel(venueName)`.
- Non-colour cues: tier text, venue name, monogram, and geometric pattern distinguish cards beyond color.
- Touch target: inherits expanded flip button hit area from `TiltCard`.
- Reduced motion: tilt and flip transitions resolve through `useMotionPreset()`.
- Announcements: none.

## Consistency

Procedural SVG backgrounds respond dynamically to `--rialto-accent`, `--rialto-accent-glow`, `--rialto-surface`, `--rialto-surface-elevated`, and `--rialto-text-primary` with zero stock photography or hardcoded hex values.

## Do and don't

| Do                                                           | Don't                                                 |
| ------------------------------------------------------------ | ----------------------------------------------------- |
| Theme venues by overriding Rialto accent and surface tokens  | Hardcode venue hex colors or stock background photos  |
| Provide a concise `memberId` for the deterministic pass code | Use the decorative placeholder as a scannable live QR |

## Gaps

None found.

# PaymentCard

Interactive 3D payment card preview built on `TiltCard` with masked card numbers, auto-detected network emblem, EMV chip, contactless glyph, status badge, gliding active-field focus frame, and back-of-card CVC/policy summary.

## When to use

Use for deposit-held, card-on-file, or booking confirmation previews. Never collect raw PAN or CVC data inside `PaymentCard`; pair with a PCI-compliant payment element for input.

## Content

Keep `statusLabel` and `policySummary` concise. Default labels, network names, and status copy come from `RialtoMessages.paymentCard`.

## States

Visual variants are `velvet` (default), `elevated`, and `tinted`. `status` supports `"active"`, `"depositHeld"`, `"cardOnFile"`, and `"expired"`. `activeField` highlights `"number"`, `"name"`, `"expiry"`, or `"cvc"` and auto-flips to the back face on `"cvc"` in uncontrolled mode.

## Accessibility

- Role and ARIA contract: inherits `role="group"` and flip button `aria-pressed` semantics from `TiltCard`.
- Keyboard map: `Enter` / `Space` on the flip toggle button switches between front and back faces.
- Focus management: focus remains on the external flip toggle button across flips.
- Accessible name: defaults to `RialtoMessages.paymentCard.regionLabel` unless `aria-label` is provided.
- Non-colour cues: status badge text and network emblem name communicate state without relying on color alone.
- Touch target: inherits expanded flip button hit area from `TiltCard`.
- Reduced motion: tilt disabled and digit/flip transitions resolved through `useMotionPreset()`.
- Announcements: screen-reader card-number label precedes the masked PAN string.

## Consistency

Strictly consumes Rialto tokens (`--rialto-surface-velvet`, `--rialto-surface-elevated`, `--rialto-surface-tinted`, `--rialto-accent-glow`, `--rialto-focus-ring`, `--rialto-font-mono`, `--rialto-font-display`, `--rialto-font-sans`) with `forced-colors` fallbacks.

## Do and don't

| Do                                                       | Don't                                               |
| -------------------------------------------------------- | --------------------------------------------------- |
| Keep `maskNumber` enabled so only the last 4 digits show | Store or render unmasked cardholder PANs by default |
| Drive `activeField` from payment-form focus events       | Replace a processor's hosted secure input field     |

## Gaps

None found.

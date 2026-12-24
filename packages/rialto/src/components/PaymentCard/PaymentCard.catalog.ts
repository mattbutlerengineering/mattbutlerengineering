/**
 * Catalog metadata for the PaymentCard component. Read by the
 * @mbe/rialto-catalog generator to emit the Zod prop schema, AI description,
 * and registry mapping.
 */
import type { CatalogMeta } from "../catalog-meta";

export const paymentCardCatalogMeta = {
  name: "PaymentCard",
  description:
    "Interactive 3D payment card preview showing a masked card number (last 4 digits only), cardholder name, expiry, network emblem, optional status badge, and back-of-card CVC/policy summary. Use for deposit-held or card-on-file confirmation previews, never to collect raw card numbers.",
  charLimits: {
    cardholderName: 48,
    expiry: 7,
    statusLabel: 32,
    policySummary: 120,
  },
} satisfies CatalogMeta;

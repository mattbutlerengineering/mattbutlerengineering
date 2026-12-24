/**
 * Catalog metadata for the LoyaltyCard component. Read by the
 * @mbe/rialto-catalog generator to emit the Zod prop schema, AI description,
 * and registry mapping.
 */
import type { CatalogMeta } from "../catalog-meta";

export const loyaltyCardCatalogMeta = {
  name: "LoyaltyCard",
  description:
    "Venue-themed 3D interactive loyalty card with procedural geometric background mesh, venue name and logo (with monogram fallback), member name, tier, points, visits, and back-of-card member ID, pass-code placeholder, and perks summary.",
  charLimits: {
    venueName: 48,
    memberName: 48,
    tier: 24,
    memberId: 32,
  },
  propSchemas: {
    perks: "z.array(z.string()).optional()",
  },
} satisfies CatalogMeta;

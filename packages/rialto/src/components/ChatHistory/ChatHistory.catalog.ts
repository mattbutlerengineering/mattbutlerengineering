/**
 * Catalog metadata for the ChatHistory component. Read by the @mbe/rialto-catalog
 * generator. Excluded from generated screens: its data and actions are callbacks
 * wired by the app, which a json-render spec cannot supply.
 */
import type { CatalogMeta } from "../catalog-meta";

export const chatHistoryCatalogMeta = {
  name: "ChatHistory",
  include: false,
  description:
    "Searchable list of past chat threads with resume, New chat and an inline delete confirm. App-wired through callbacks, so it is not offered to generated screens.",
} satisfies CatalogMeta;

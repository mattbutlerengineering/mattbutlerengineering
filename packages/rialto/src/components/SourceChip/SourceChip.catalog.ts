import type { CatalogMeta } from "../catalog-meta";

export const sourceChipCatalogMeta = {
  name: "SourceChip",
  description:
    "Numbered inline citation that opens the venue record behind a claim. Give it the citation number, a label naming the record, and an optional same-origin or https href; without a safe href it is a plain chip.",
  propSchemas: {
    n: "z.number().int().min(1)",
    label: "z.string().max(120)",
    href: "z.string().optional()",
  },
} satisfies CatalogMeta;

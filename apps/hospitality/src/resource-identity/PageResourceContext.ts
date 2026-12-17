import { createContext } from "react";
import type { ConceptId, ResourceId } from "./registry.js";

/**
 * The resource the current page is about, or `null` for a page that names none. Provided by
 * `PageIdentityScope`; `PageHeader` reads it. With no provider it is `null`, so a header outside
 * the dashboard layout draws no chip and no edge.
 */
export const PageResourceContext = createContext<ResourceId | null>(null);

/**
 * The concept the current page is about (ADR-071), for pages that name no resource. `PageHeader`
 * draws its sticker, with no tint and no edge: a concept has no identity slot.
 */
export const PageConceptContext = createContext<ConceptId | null>(null);

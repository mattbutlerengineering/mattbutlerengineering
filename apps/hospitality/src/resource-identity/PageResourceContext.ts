import { createContext } from "react";
import type { ResourceId } from "./registry.js";

/**
 * The resource the current page is about, or `null` for a page that names none. Provided by
 * `PageIdentityScope`; `PageHeader` reads it. With no provider it is `null`, so a header outside
 * the dashboard layout draws no chip and no edge.
 */
export const PageResourceContext = createContext<ResourceId | null>(null);

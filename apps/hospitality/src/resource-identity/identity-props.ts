import { identityForTerm } from "./registry.js";

/**
 * The attributes that put a plain element (a list item, a fieldset) under a resource's identity
 * scope, for surfaces that are not a rialto `Card`. Empty for anything that is not a resource.
 */
export function identityProps(resource: string): { readonly "data-identity"?: string } {
  const identity = identityForTerm(resource);
  return identity ? { "data-identity": identity.slot } : {};
}

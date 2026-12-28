/** The name to greet a guest by, or `null` when there is none: a stored name may carry stray spaces. */
export function firstNameOf(name: string | null | undefined): string | null {
  return name?.trim().split(/\s+/)[0] || null;
}

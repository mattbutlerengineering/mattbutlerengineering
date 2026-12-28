/**
 * Matches an email whatever its letter case, and nothing else.
 *
 * Prisma runs a case-insensitive `equals` as SQL ILIKE without escaping it, so "_" would stand for
 * any character and "ana_ruiz@" would match "ana.ruiz@". Use this for every such lookup.
 */
export function sameEmail(email: string): { equals: string; mode: "insensitive" } {
  return { equals: email.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" };
}

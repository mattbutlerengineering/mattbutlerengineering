/**
 * Case-insensitive email equality. Prisma runs `equals` with
 * `mode: "insensitive"` as an ILIKE and does not escape the value, so `_`, `%`
 * and `\` must be escaped to match only themselves.
 */
export function sameEmail(email: string): { equals: string; mode: "insensitive" } {
  return { equals: email.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" };
}

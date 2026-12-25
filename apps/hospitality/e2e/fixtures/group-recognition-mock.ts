/**
 * Hidden group-recognition consent state shared by the visual and locale-sweep
 * harnesses (#13859). Kept in a hashed, non-spec module: `@mbe/hospitality`'s
 * test tasks exclude `.spec.ts` files from their turbo inputs, so a mock body
 * defined inline in a spec could change without re-running the mock guards.
 * `e2e/fixtures/group-recognition-mock.test.ts` pins its schema shape.
 */
export const HIDDEN_GROUP_RECOGNITION = {
  available: false,
  groupName: null,
  consented: false,
  consentedAt: null,
  revokedAt: null,
} as const;

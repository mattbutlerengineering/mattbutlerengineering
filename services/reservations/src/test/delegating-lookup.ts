/**
 * A function whose every call goes to whatever `current()` returns at call
 * time. Lets one Fastify app, built once per file in `beforeAll`, hold a single
 * `venueMembershipLookup` / `venueRoleLookup` reference while each test assigns
 * its own lookup (a fresh `vi.fn`, a different role, a non-member): the app
 * consults the lookup per request, so the current test's is the one that
 * answers, exactly as an app built for that test would.
 *
 * Same idea as `delegating-payments.ts`, for the function-shaped seams.
 */
export function delegatingLookup<Args extends unknown[], Result>(
  current: () => (...args: Args) => Result
): (...args: Args) => Result {
  return (...args) => current()(...args);
}

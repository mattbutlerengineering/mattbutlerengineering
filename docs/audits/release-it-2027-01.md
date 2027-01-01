# Release It! audit, January 2027

Services and shared packages, judged against the `release-it` skill in [`wondelai/skills`](https://github.com/wondelai/skills) (commit `b42b7c3`). Prior passes covered UI only ([refactoring-ui](./refactoring-ui-2026-12.md), [ux-skills](./ux-skills-2026-12.md), [modern web guidance](./2026-12-modern-web-guidance.md)). This one covers what a venue or guest feels when a dependency is slow: a hung text, a stuck deposit, a frozen booking screen.

Scope: source on `origin/main`, read only. Nothing was run. Other backend skills in the repo (`ddia-systems`, `domain-driven-design`, `clean-architecture`) are left for later passes.

## Scores

| Area                                | Score | Main reason                                                                 |
| ----------------------------------- | ----- | --------------------------------------------------------------------------- |
| Timeouts on outbound calls          | 8/10  | Every `fetch` checked has a timeout. The Stripe client uses the SDK default |
| Idempotency of outside writes       | 9/10  | Stripe, SMS and closure commands carry keys; claims precede side effects    |
| Job lease against provider timeouts | 6/10  | Stripe's 80 s default outlasts the 60 s job lease                           |
| Health and readiness                | 8/10  | Separate liveness and readiness; auth probe validated at boot               |
| Circuit breaking and load shedding  | 4/10  | Rate limits exist. No breaker on any provider                               |

## Findings

**R1. The Stripe client has no explicit timeout (checked).** `services/reservations/src/services/stripe.ts` builds the SDK with `new StripeCtor(this.apiKey)`. `stripe@23.4.0` defaults to `DEFAULT_TIMEOUT = 80000`. The job worker's lease is 60 s (`postgres-job-worker.ts`, `DEFAULT_LEASE_MS`). The SMS sender already sets a 30 s try timeout for exactly this reason (`sms-sender.ts`). A slow Stripe call can outlive the lease, so a second worker claims the same job. Stripe idempotency keys make the repeat safe for charges and cancels. The cost is a duplicated, confusing in-flight state and a stuck deposit, which a host feels at the door. Fix: pass `timeout` below the lease, with a test that reads it back.

**R2. No circuit breaker on any provider (one read).** Twilio, Stripe, Langfuse and the reservations upstream from the agent service each time out alone. Nothing stops a dead provider taking a full timeout on every request. For Langfuse this only costs feedback. For SMS and Stripe it holds a worker slot per attempt. Low urgency while volume is small; it matters on a busy Friday.

**R3. Readiness does not name Stripe or Twilio (one read).** `registerStandardChecks` probes the database and Auth0. A venue cannot tell "deposits are down" from "we are down". Not a defect for traffic routing: a provider outage should not pull the service from rotation.

## Passed

- Agent service calls to reservations, Langfuse and the guest bot all set `AbortSignal.timeout`.
- `@mbe/auth` userinfo fallback sets a timeout; `@mbe/api-client` combines a timeout with the caller's signal.
- Time-upgrade notifications claim with a unique key, use per-channel keys, and never reverse a committed move when a provider fails.
- Completed-visit deposits keep keys for longer than Stripe replays a stored error.

## Draft ADR

The ADR check accepts only `active`, `superseded` and `deprecated`, so the draft lives here until the Owner accepts it. It takes effect when it lands in `docs/adr/` as the next number. R2 and R3 ask for no decision until a second provider incident shows the need.

### Draft ADR: Every Provider Call Times Out Before the Job Lease Ends

Proposed from the [January 2027 Release It! audit](../audits/release-it-2027-01.md) (finding R1). Awaiting the Owner.

#### Context

A job holds a 60 s lease (`postgres-job-worker.ts`). A provider call that runs past it lets a second worker claim the same job. The SMS sender already sets a 30 s try timeout for this reason. The Stripe client relies on the SDK default of 80 s.

#### Decision

1. Each outbound provider client sets an explicit timeout shorter than the lease of any job that calls it.
2. A test reads the configured timeout back and compares it with the lease.

#### Consequences

- A slow provider fails one job early instead of duplicating it.
- Retried work depends on the existing idempotency keys.

#### Alternatives

**Extend the lease.** It delays recovery from a dead worker.

## Follow-ups

R1: #15644.

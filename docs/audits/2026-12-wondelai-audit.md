# Wondel.ai audit: door flow, guest funnel, Rialto controls, booking reliability (2026-12-31)

Tracker: #15621. Skills: [`wondelai/skills`](https://github.com/wondelai/skills) at `b42b7c3`. Code: `origin/main` at `c33c4f3bf`.

Fixed since the audit: R1 (#15698), C1 and C2 (#15702). Fix PRs: C4 (#15714) and R4, failure reporting only (#15716). The rows below describe the code at the audited commit.

Line numbers are as of that commit. Every finding was re-checked against `d7a448e064` before this was committed.

Source reading only. Nothing was built, run or rendered. Sizes and failure scenarios are inferred from code.

## Already covered, not repeated here

- #15532 (`refactoring-ui`): drafts became ADR-092 to ADR-098.
- #15533 (ten UX skills): ADR-099 to ADR-106 have since landed.
- [Release It! audit](./release-it-2027-01.md): provider timeouts. It found the Stripe timeout (R3 here, filed as #15644) and carries its own draft ADR.

This pass adds what those did not: task flows through the host's night and the guest's booking, component API and touch behavior, and service architecture.

## Lenses

| Area       | Skills                                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| App flows  | improve-app, jobs-to-be-done, design-everyday-things, ux-heuristics, microinteractions, steve-jobs-design-review                        |
| Components | refactoring-ui, web-typography, software-design-philosophy, design-everyday-things, microinteractions                                   |
| Services   | improve-code-quality, release-it, ddia-systems, clean-architecture, domain-driven-design, software-design-philosophy, high-perf-browser |

The business, sales and marketing skills were left out. They do not judge an app or its components.

## Proposal

Four slices, ranked by what a venue or guest feels ([PRODUCT.md](../../PRODUCT.md)). Effort: S, M, L.

### Slice 1: a booking never silently loses its follow-ups

| ID  | Problem                                                                                                     | Evidence                                                              | Change                                                         | Effort |
| --- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------- | ------ |
| R1  | A failed confirmation email also skips both reminders. The chain stops at the first failure                 | `services/reservations/src/transitions/plan.ts:186-195`, `run.ts:122` | Schedule reminders first, and send the confirmation as a job   | S      |
| R2  | Confirmation and reminder scheduling run detached after commit. A deploy or crash in that window loses them | `transitions/run.ts:137`                                              | Write job rows in the booking transaction (draft A)            | M      |
| R3  | The Stripe client sets no timeout on the guest deposit path                                                 | `services/reservations/src/services/stripe.ts:169`                    | Tracked in #15644                                              | S      |
| R4  | A job that exhausts its retries only logs and marks the row `FAILED`. Nothing deletes old rows              | `services/postgres-job-worker.ts:275-295`                             | Report to Sentry, alert on oldest pending age, prune (draft B) | S      |

R1 changes an order that `plan.test.ts:275` pins on purpose.

### Slice 2: the host finishes door tasks on the Host stand

| ID  | Problem                                                                                         | Evidence (`apps/hospitality/src/`)                                                  | Change                                                  | Effort |
| --- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------- | ------ |
| H1  | A guest's "running late" signal shows on the Timeline and floor plan editor, not the Host stand | `pages/TimelinePage.tsx:281`, `pages/HostStandPage.tsx:753-771`                     | Show it on arrival rows and floor tables                | M      |
| H2  | A party more than 45 minutes late leaves the arrivals list while still confirmed                | `components/host-stand/HostStandPanel.tsx:16,92`                                    | Keep it under "Late" with Call and No-show              | M      |
| H3  | "Seat walk-in" on a table only sets `OCCUPIED`. No party, covers or guest is recorded           | `components/host-stand/TableActionDrawer.tsx:31`, `pages/HostStandPage.tsx:316-319` | Open the walk-in dialog with the table chosen (draft D) | M      |
| H4  | "Walk-in" leaves the Host stand for the Timeline                                                | `pages/HostStandPage.tsx:686`                                                       | Mount the dialog on the stand                           | S-M    |
| H5  | With no free table, the walk-in dialog has no route to the waitlist                             | `components/timeline/WalkInDialog.tsx:452-455`                                      | Offer "Add to waitlist" and carry the typed details     | M      |
| H6  | Staff cannot quote a wait before adding a party, or see how long one has waited                 | `pages/WaitlistPage.tsx:202-322,486-490`                                            | Show the estimate first, then "Quoted 20, waited 32"    | M      |

H1 is a gap left from #8453. H5 is already required by ADR-044.

### Slice 3: Rialto controls staff can hit

| ID  | Problem                                                                                          | Evidence (`packages/rialto/src/components/`)         | Change                                           | Effort |
| --- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------ | ------ |
| C1  | `ConfirmDialog` buttons have no touch floor. The ADR-100 discard question reuses the same CSS    | `ConfirmDialog/ConfirmDialog.module.css:1-16`        | Render `Button` (draft F)                        | S      |
| C2  | Toast Undo is one line of small text, and close is 24px                                          | `Toast/Toast.module.css:154-188`                     | 44px hit area on coarse pointers (draft F)       | S      |
| C3  | A toast with an action disappears after 4 seconds unless the caller overrides it                 | `Toast/ToastContext.ts:4-16`                         | Default to 10 seconds when `action` is set       | S      |
| C4  | A press that starts inside a dialog and ends on the backdrop can close it                        | `Dialog/Dialog.tsx:187-189,219-221`                  | Dismiss only when both ends are on the overlay   | S      |
| C5  | The default `ConfirmDialog` shows a success tick and focuses Confirm, including for venue closes | `ConfirmDialog/ConfirmDialog.tsx:26-41,93,106-111`   | Drop the tick, and focus Cancel for venue closes | S      |
| C6  | `toast()` returns no id, so `dismiss()` cannot be used. The stack has no cap                     | `Toast/ToastContext.ts:57-60`, `Toast/Toast.tsx:159` | Return the id and cap the stack                  | M      |
| C7  | Field `error` is a boolean on most components and a string on three. The error replaces the hint | `Input/Input.tsx:99-108`                             | Accept `boolean \| string` and keep the hint     | M      |

C3 would amend ADR-099.

### Slice 4: guest funnel, capacity and upkeep

| ID  | Problem                                                                                            | Evidence                                                                              | Change                                                        | Effort |
| --- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------ |
| G1  | A full day offers no nearby day at the same venue                                                  | `apps/hospitality/src/components/booking-widget/TimeSlotPicker.tsx:404-444`           | Offer the next three days with a table                        | L      |
| G2  | The preferred time the guest picks does not change how results are shown                           | `booking-widget/BookingWidget.tsx:581-609`                                            | List the closest times first                                  | S      |
| S1  | A rush at one venue slows all venues: a pool of 3 connections on one instance (measured in #15061) | `packages/database/src/index.ts:54,141`                                               | Cap per-venue public work, then revisit the pool (draft C)    | M      |
| S2  | One serial job loop lets slow refunds delay waitlist and hold expiries                             | `services/postgres-job-worker.ts:159-162`                                             | Measure lag, then split lanes (draft B)                       | S-M    |
| S3  | Table occupancy is written three times and the copies differ                                       | `services/book-slot.ts:285-352`, `eventAccept.ts:177-205`, `closure-apply.ts:159-231` | One shared check                                              | M      |
| S4  | Each live event refetches whole lists at once on every staff screen                                | `apps/hospitality/src/hooks/useSSESync.tsx:290-292`                                   | Measure, then batch invalidations                             | S      |
| S5  | An unused BullMQ path sits beside the Postgres queue that production runs                          | `services/notifier-runtime.ts:68-82`                                                  | Remove it (draft A supersedes ADR-019)                        | M      |
| S6  | `useBookingFlow.ts` is 2317 lines with 59 commits since September, 39 of them fixes                | `apps/hospitality/src/components/booking-widget/useBookingFlow.ts`                    | Split it when the next funnel feature lands                   | L      |
| C8  | Nine Rialto components (1,724 lines) are imported by no app and no other component                 | BarChart, DateRangePicker, PaymentCard and six more                                   | Check the #11928 decisions, then remove or keep with a reason | S-M    |

## Draft ADRs

None binds until the Owner accepts it. The ADR check has no `proposed` status, so the drafts live here. An accepted draft moves to `docs/adr/` under the next free number.

### Draft A: Follow-up Work Is Committed With the State Change

Covers R1, R2, S5.

#### Context

A booking commits, then its confirmation email and reminder jobs run as a detached promise chain (`services/reservations/src/transitions/run.ts`). A restart in that window loses them, and no sweep rebuilds them. A failed email also stops the reminders behind it. Big Table emails already use an outbox (`services/reservations/src/services/big-table-jobs.ts`). ADR-019 describes BullMQ delivery, but production runs the Postgres queue.

#### Decision

1. Any email, SMS, reminder or money action caused by a booking write is a `scheduled_jobs` row written in the same transaction.
2. One follow-up never depends on another succeeding.
3. The Postgres queue is the only queue. On acceptance, this ADR supersedes ADR-019 and the BullMQ path is removed.

#### Consequences

- Confirmation email becomes a retried job. Its delivery can lag by one poll interval.
- Handlers must be idempotent.
- `plan.test.ts` changes, because it pins today's order.
- Check to add with the first change: a test that fails the send and asserts the reminder rows exist.

#### Alternatives Considered

- Reorder the chain only: fixes the email case, not the restart case.
- A reconciliation sweep: repairs late and needs its own definition of what is missing.

### Draft B: Background Jobs Report Failure and Are Bounded

Covers R4, S2.

#### Context

One serial loop runs reminders, refunds, closure notices and expiries (`services/reservations/src/services/postgres-job-worker.ts`). A job that exhausts its attempts is logged and marked `FAILED`. No alert reads it and no code deletes old rows.

#### Decision

1. A final job failure is reported to Sentry with its job type.
2. The age of the oldest due job is measured and alerts past a stated limit.
3. Completed and cancelled rows are deleted after a stated number of days.
4. When measured lag threatens an expiry, expiries get their own lane.

#### Consequences

- Lost refunds and reminders become visible before a guest reports them.
- The limits in rules 2 and 3 are set in the implementing change.
- Check to add with the first change: a test that exhausts a job and asserts the report.

#### Alternatives Considered

- Split lanes now: no lag data yet shows the need.
- A hosted queue: a new dependency for a volume Postgres handles.

### Draft C: One Instance and a Stated Connection Budget

Covers S1.

#### Context

The reservations service runs one instance with a pool of 3 connections. Its event emitter, presence store and some limits live in process memory. Load results in #15061 show one venue's rush slowing another.

#### Decision

1. The service is designed for one instance until this ADR is superseded. A rolling deploy may briefly run two, and new code must be safe then.
2. New process-local state is listed in the service's `CLAUDE.md` with what breaks at two instances.
3. Public booking work for one venue may not take every connection.
4. A change to pool size or instance count reruns the booking load scripts and records the result.

#### Consequences

- Staff screens keep working during a guest rush once rule 3 is built.
- Scaling out becomes a planned change with a known list of blockers.
- This is a judgment rule. Only rule 3 gets a test.

#### Alternatives Considered

- Scale to two instances now: breaks in-process events.
- Raise the pool alone: bounded by the database plan, and it does not isolate venues.

### Draft D: Seating a Party Records the Party

Covers H3.

#### Context

On the Host stand, "Seat walk-in" sets a table to `OCCUPIED` and creates no booking. Covers and guest history miss that party.

#### Decision

1. A control that says it seats people captures at least party size and creates or links a booking.
2. Setting a table status without a party is allowed only under a label that does not claim to seat anyone.

#### Consequences

- One more step for the host: party size.
- Nightly covers match the room.
- Check to add with the first change: a test that the drawer action opens the walk-in dialog.

#### Alternatives Considered

- Keep the one-tap status change: fast, but the label is untrue.
- Create a booking with a guessed size: puts invented covers in the numbers.

### Draft E: Door Tasks Finish on the Host Stand

Covers H1, H2, H4.

#### Context

The Host stand is the screen built for the door. Walk-in navigates away from it, a guest's late signal does not reach it, and a party 45 minutes late drops off its arrivals list.

#### Decision

1. Seat, walk-in, waitlist, late and no-show can each be completed on `/host`.
2. A signal the guest is told the venue received shows on every staff screen that seats or releases that booking.
3. A confirmed party stays listed until someone seats, cancels or marks it no-show.
4. Other pages reuse the same components. This extends ADR-089.

#### Consequences

- The Host stand gets denser. Rows must stay readable on a tablet (ADR-055).
- Check to add with the first change: a test that renders the stand with a late signal.

#### Alternatives Considered

- Keep the Timeline as the home for service actions: costs a page change per walk-in.
- Merge the two pages: far larger than the problem.

### Draft F: Every Pressable Rialto Control Meets the Touch Floor

Covers C1, C2.

#### Context

ADR-054 sets a 44px floor under `pointer: coarse` for `Button` and `Input`. Controls that draw their own `<button>`, such as `ConfirmDialog` actions and Toast Undo and close, fall below it.

#### Decision

1. Under `pointer: coarse`, every pressable element Rialto renders has a hit area of at least 44px. The glyph may stay small.
2. A component renders `Button` rather than its own styled `<button>` where `Button` can express it.
3. On acceptance, this ADR amends ADR-054.

#### Consequences

- Some toasts and dialogs get taller on touch screens.
- Check to add with the first change: a test over component CSS that replaces per-component assertions.

#### Alternatives Considered

- Fix the two components only: the next custom button slips the same way.
- Apply the floor to mouse pointers too: ADR-054 rejected this after it broke page height budgets.

## Suggested order

1. R1, R3, R4, C1, C2, C4: small and independent.
2. R2.
3. H1 and H2 together, then H3, H4 and H5 together.
4. The rest, with S2 and S4 measured before they are changed.

## Not checked

- No screen was rendered and no test was run.
- Most Rialto components were not read one by one.
- The time-upgrade code and the availability engine were not audited.
- The users service got a light pass.
- This was not a security audit.

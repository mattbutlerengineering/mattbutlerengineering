# Runbook: Reservation Time Upgrades — Pilot Rollout, Operations & Evaluation

> **Tracking:** Part of `#13115` · Issue `#13125`
> **Phase 0 baseline protocol:** [`docs/features/reservation-time-upgrades/pilot-protocol.md`](../features/reservation-time-upgrades/pilot-protocol.md)
> **Domain glossary:** [`docs/domain/ubiquitous-language.md`](../domain/ubiquitous-language.md)
> **Key services:** `services/reservations/src/services/time-upgrade-matcher.ts`, `services/reservations/src/services/time-upgrade-notifications.ts`, `services/reservations/src/services/venue-time-upgrade.ts`
> **Key routes:** `services/reservations/src/routes/manage-time-upgrade.ts`, `services/reservations/src/routes/venue-time-upgrade.ts`

## Verification Status (Honest Separation)

No live single-venue production pilot has been executed yet. Never populate pilot outcome fields with fabricated or rehearsal figures.

**Owner decision (2026-12-26, `#13966`):** there is no venue for the time-upgrade pilot for now. No single-party pilot decision or chain-research decision is recorded. `#13126` and `#13127` stay deferred until a pilot decision is recorded.

| Verification Layer                                                                     | Status   | Evidence / Owner                                                                                                            |
| -------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| Automated unit & end-to-end rehearsal (all 6 scenarios + failure/concurrency paths)    | Verified | `services/reservations/src/services/time-upgrade-pilot-rehearsal.test.ts` + `time-upgrade-*.test.ts`                        |
| Real-Postgres RLS, constraint, lock-order & concurrency integration tests              | CI-gated | `time-upgrade-authorization.integration.test.ts`, `time-upgrade-matcher.integration.test.ts` (runs when `DATABASE_URL` set) |
| Tablet host/operator & mobile/desktop guest Playwright E2E specs                       | Existing | `apps/hospitality/e2e/time-upgrades.spec.ts`, `apps/hospitality/e2e/time-upgrades-guest.spec.ts`                            |
| Staging/prod migration rehearsal (`db:migrate:deploy`)                                 | Pending  | Operator executes before pilot enablement                                                                                   |
| Deployed guest & host smoke checks + live pause drill                                  | Pending  | Operator executes against pilot Venue before setting `ACTIVE`                                                               |
| Live single-venue pilot metrics (28-day baseline vs. 28-day pilot, optional +14d ext.) | Pending  | Recorded below only after live pilot window completes                                                                       |

---

## 1. Pre-Rollout Checklist (Single-Venue Pilot)

Complete every item before changing `venues.time_upgrade_mode` from `DISABLED` to `OBSERVATION` or `ACTIVE`.

### Database & Migrations

1. Confirm these migrations are applied in order via `pnpm --filter @mbe/reservations-service db:migrate:deploy` (or the `db-migrate` DO job — never `db:migrate`):
   - `services/reservations/prisma/migrations/20261222000100_add_reservation_time_upgrade_authorizations`
   - `services/reservations/prisma/migrations/20261222010000_add_time_upgrade_matching`
   - `services/reservations/prisma/migrations/20261224120000_slot_alert_standardization`
2. Verify the pilot Venue starts inert (`time_upgrade_mode = 'DISABLED'`):
   ```sql
   SELECT id, name, iana_timezone, time_upgrade_mode, host_emergency_close
   FROM venues
   WHERE id = '<PILOT_VENUE_ID>';
   ```
3. Confirm `iana_timezone` is populated and valid (required by ADR-029 and DST-safe notice formatting).

### Policy Parity & Notification Readiness

1. Keep the pilot Venue on the **same direct-fill and future-request (`SlotAlert`) policy** as its baseline comparison period (do not alter pacing, turns, table features, `guestModificationCutoffHours`, or `SlotAlert` settings during comparison).
2. Confirm outbound notification channels are configured (`emailEnabled` / `smsEnabled` wired in `services/reservations/src/app.ts`). Automated moves refuse before commit with `no_contact_method` when no supported channel exists for the Guest.
3. Confirm `GET /api/v1/reservations/health` returns healthy and Redis/BullMQ queue workers are running (inline fallback exists only when `JobQueueUnavailableError` is raised).
4. Confirm Phase 0 (`OBSERVATION`) passed with zero mutations, zero outbound messages, zero PII leakage, and matched baseline minimums from [`pilot-protocol.md`](../features/reservation-time-upgrades/pilot-protocol.md).

### Deployed Smoke Checks (Before `ACTIVE`)

1. **Guest flow:** Open a test `CONFIRMED` Reservation manage link → verify time-upgrade checkbox defaults unchecked → opt in for an earlier slot → verify badge shows `Active` → withdraw → verify badge shows `Withdrawn`.
2. **Host/operator flow:** Open Hospitality tablet `settings`, `timeline`, and `night` → verify `time-upgrade-mode-badge`, changed-reservation drawer (`GET /api/v1/venues/:id/time-upgrades/changes`), and pilot report (`GET /api/v1/venues/:id/time-upgrades/report`).
3. **Pause drill:** Perform Section 2 below once on the pilot Venue before admitting real Guest moves.

---

## 2. Pause / Kill-Switch Drill & Rollback

### Immediate Pause (Zero Downtime)

Switching `time_upgrade_mode` to `DISABLED` acquires `SELECT ... FROM venues FOR UPDATE`, serializing cleanly with any in-flight `bookSlot` (`FOR SHARE`) upgrade transaction.

- **Who can pause:**
  - `owner`, `manager`, or platform `admin` can switch between `DISABLED`, `OBSERVATION`, and `ACTIVE` at any time.
  - `host` can pause to `DISABLED` **only** when `venues.host_emergency_close = true` (otherwise returns `403`).
- **UI path:** Hospitality tablet → **Settings** or **Timeline** status bar → click Pause (`time-upgrade-pause-button` / `timeline-time-upgrade-pause`).
- **API path:**
  ```bash
  curl -X PATCH "https://api.mattbutlerengineering.com/api/v1/venues/<PILOT_VENUE_ID>/time-upgrades/mode" \
    -H "Authorization: Bearer <TOKEN>" \
    -H "Content-Type: application/json" \
    -d '{"timeUpgradeMode":"DISABLED"}'
  ```
- **Emergency SQL fallback (only if API/UI is unreachable):**
  ```sql
  BEGIN;
  SELECT set_config('app.venue_id', '<PILOT_VENUE_ID>', true);
  UPDATE venues SET time_upgrade_mode = 'DISABLED', updated_at = NOW() WHERE id = '<PILOT_VENUE_ID>';
  COMMIT;
  ```

### Expected State After Pause

- Queued or new opening events return `disabled` and perform zero mutations.
- Already-committed moves remain `CONFIRMED` at their upgraded time and stay visible in `listChanges` and on the Timeline.
- Existing `ACTIVE` authorizations remain untouched and Guests can still withdraw them.
- `PENDING` / `FAILED` notifications remain visible and actionable via manual host follow-up.

### Rollback Procedure

1. Pause the Venue to `DISABLED` (stops all automated moves immediately).
2. Review any `PENDING` or `FAILED` rows in `reservation_time_upgrade_notifications` and complete manual Guest outreach if needed (see Section 3).
3. Leave `reservation_time_upgrade_authorizations`, `reservation_time_upgrade_opening_events`, `reservation_time_upgrade_notifications`, and `reservation_events` rows intact (append-only audit history; do **not** drop or truncate tables during rollback).
4. If a code regression requires binary rollback, revert the offending PR or redeploy the previous known-good release via `deploy-services.yml`.
5. Keep the Venue at `DISABLED` until root cause is fixed, covered by a regression test, and verified in CI.

---

## 3. Incident Handling

Monitor stop thresholds daily (notification failures) and weekly (complaints, late seating, no-shows, cancellations, net covers) per [`pilot-protocol.md` § Stop Thresholds](../features/reservation-time-upgrades/pilot-protocol.md#stop-thresholds-automatic-pilot-pause).

### A. Failed or Stuck Guest Notices (`FAILED` / stale `PENDING`)

- **Impact:** The committed move is **never** rolled back on provider failure. Guests must still be informed manually.
- **Action:**
  1. Open Timeline → Time-upgrade changes drawer (or query `GET /api/v1/venues/:id/time-upgrades/changes?notificationStatus=FAILED`).
  2. Contact the Guest via phone/host channel using the updated time and service date.
  3. Record manual follow-up (does **not** overwrite `FAILED` status in pilot metrics):
     ```bash
     curl -X POST "https://api.mattbutlerengineering.com/api/v1/venues/<PILOT_VENUE_ID>/time-upgrades/<AUTH_ID>/follow-up" \
       -H "Authorization: Bearer <TOKEN>" \
       -H "Content-Type: application/json" \
       -d '{"note":"Called guest to confirm updated time"}'
     ```
  4. If daily notification failure rate exceeds **5.0%** (min 20 attempts), pause the Venue immediately.

### B. Unexpected or Inconsistent Moves (`consistent: false`)

- `deriveChangeSummary` sets `consistent: false` when a `CONSUMED` authorization's Reservation no longer matches `target_start_time` / `target_end_time`. Usually this is a legitimate post-move manual edit by staff or the Guest.
- Inspect `reservation_events` for the Reservation to confirm whether `actor_type` was `staff`/`guest` (expected) vs. `system`/`time-upgrade` (investigate immediately and pause the Venue):
  ```sql
  SELECT id, reservation_id, kind, actor_type, actor_id, from_state, to_state, created_at
  FROM reservation_events
  WHERE venue_id = '<PILOT_VENUE_ID>'
    AND reservation_id = '<RESERVATION_ID>'
  ORDER BY created_at DESC;
  ```

### C. Double-Assignment Check (Zero Tolerance)

Run immediately on any host complaint or daily during the first pilot week. Expected result: **0 rows**.

```sql
SELECT
  a.table_id,
  a.id AS reservation_a,
  b.id AS reservation_b,
  a.start_time AS a_start,
  a.end_time AS a_end,
  b.start_time AS b_start,
  b.end_time AS b_end
FROM reservations a
JOIN reservations b
  ON a.venue_id = b.venue_id
 AND a.table_id = b.table_id
 AND a.id < b.id
WHERE a.venue_id = '<PILOT_VENUE_ID>'
  AND a.date BETWEEN '<FROM_DATE>'::date AND '<TO_DATE>'::date
  AND a.status NOT IN ('CANCELLED', 'NO_SHOW')
  AND b.status NOT IN ('CANCELLED', 'NO_SHOW')
  AND a.start_time < b.end_time
  AND a.end_time > b.start_time;
```

If any row is returned: **pause immediately**, reassign the affected Table manually, contact the Guests, and treat as a SEV-1 pilot blocker.

### D. Recursion / Duplicate-Event Check

Expected result for `SKIPPED_RECURSION` triggered by automated moves: verify no unauthorized chained move executed (`reason = 'recursive_upgrade_blocked'`).

```sql
SELECT outcome, reason, COUNT(*) AS event_count
FROM reservation_time_upgrade_opening_events
WHERE venue_id = '<PILOT_VENUE_ID>'
  AND service_date BETWEEN '<FROM_DATE>' AND '<TO_DATE>'
GROUP BY outcome, reason
ORDER BY outcome, reason;
```

---

## 4. Pilot Evaluation Harness & Read-Only Queries

All evaluation queries are read-only and return aggregate counts only (zero Guest PII). Use the exact same `<FROM_DATE>` / `<TO_DATE>` local civil dates and matched weekday × service period design defined in [`pilot-protocol.md`](../features/reservation-time-upgrades/pilot-protocol.md).

### A. Disjoint Covers & Upgrade Outcomes (API)

Preferred source: `GET /api/v1/venues/<PILOT_VENUE_ID>/time-upgrades/report?from=<FROM_DATE>&to=<TO_DATE>`

Invariant to verify before trusting any table below:

```text
completedCovers.total === completedCovers.upgraded + completedCovers.direct + completedCovers.subsequent
```

### B. Authorization & Notification Lifecycle Breakdown (SQL)

```sql
SELECT status, COUNT(*) AS auth_count
FROM reservation_time_upgrade_authorizations
WHERE venue_id = '<PILOT_VENUE_ID>'
  AND service_date BETWEEN '<FROM_DATE>' AND '<TO_DATE>'
GROUP BY status
ORDER BY status;

SELECT n.status, COUNT(*) AS notice_count
FROM reservation_time_upgrade_notifications n
JOIN reservation_time_upgrade_authorizations a ON a.id = n.authorization_id
WHERE n.venue_id = '<PILOT_VENUE_ID>'
  AND a.service_date BETWEEN '<FROM_DATE>' AND '<TO_DATE>'
GROUP BY n.status
ORDER BY n.status;
```

### C. Guardrails (No-Shows & Cancellations)

```sql
SELECT
  date,
  COUNT(*) FILTER (WHERE status = 'COMPLETED') AS completed_res,
  COALESCE(SUM(party_size) FILTER (WHERE status = 'COMPLETED'), 0) AS completed_covers,
  COUNT(*) FILTER (WHERE status = 'NO_SHOW') AS no_shows,
  COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancellations
FROM reservations
WHERE venue_id = '<PILOT_VENUE_ID>'
  AND date BETWEEN '<FROM_DATE>'::date AND '<TO_DATE>'::date
GROUP BY date
ORDER BY date;
```

### D. Future-Request (`SlotAlert`) Accounting Parity

```sql
SELECT
  status,
  COUNT(*) AS alert_count,
  COUNT(*) FILTER (WHERE notified_at IS NOT NULL) AS offered_count
FROM slot_alerts
WHERE venue_id = '<PILOT_VENUE_ID>'
  AND date BETWEEN '<FROM_DATE>' AND '<TO_DATE>'
GROUP BY status
ORDER BY status;
```

---

## 5. Pilot Evaluation Record Template

Fill in **only after** the live single-venue pilot completes its 28-day window (or 42-day max single extension). Leave cells as `PENDING` until measured.

| Metric                                            | Baseline Arm (Matched) | Pilot Arm | Delta / 95% CI | Predeclared Bar ([`pilot-protocol.md`](../features/reservation-time-upgrades/pilot-protocol.md)) | Status  |
| ------------------------------------------------- | ---------------------- | --------- | -------------- | ------------------------------------------------------------------------------------------------ | ------- |
| Comparable service periods                        | PENDING                | PENDING   | PENDING        | `>= 20` per arm                                                                                  | PENDING |
| Unique eligible preferences (30m deduped)         | PENDING                | PENDING   | PENDING        | `>= 200` per arm                                                                                 | PENDING |
| Released-slot events (all buckets)                | PENDING                | PENDING   | PENDING        | `>= 100` per arm                                                                                 | PENDING |
| Completed covers per service                      | PENDING                | PENDING   | PENDING        | `>= +1.5%` rel. AND `>= +0.5` covers/service                                                     | PENDING |
| Initial conversion rate                           | PENDING                | PENDING   | PENDING        | Non-inferior (lower 95% CI `>= -1.0 pp`)                                                         | PENDING |
| Net incremental covers (moves + refills − disp.)  | N/A                    | PENDING   | PENDING        | `>= 0` in conservative backfill scenario                                                         | PENDING |
| Notification failure rate                         | N/A                    | PENDING   | PENDING        | Warning `> 2.0%`, Stop `> 5.0%` (min 20 attempts)                                                | PENDING |
| No-show rate                                      | PENDING                | PENDING   | PENDING        | Warning `+1.5 pp`, Stop `>= +3.0 pp`                                                             | PENDING |
| Cancellation rate                                 | PENDING                | PENDING   | PENDING        | Warning `+2.0 pp`, Stop `>= +4.0 pp`                                                             | PENDING |
| Late seating rate                                 | PENDING                | PENDING   | PENDING        | Warning `+3.0 pp`, Stop `>= +5.0 pp`                                                             | PENDING |
| Guest complaints / 100 seated parties             | PENDING                | PENDING   | PENDING        | Warning `+1.0`, Stop `>= +2.0` (or `>= 3` severe)                                                | PENDING |
| Double table assignments                          | 0 (expected)           | PENDING   | PENDING        | `0` (zero tolerance)                                                                             | PENDING |
| Unauthorized moves / changed terms                | 0 (expected)           | PENDING   | PENDING        | `0` (zero tolerance)                                                                             | PENDING |
| **Estimated contribution after costs** (see note) | N/A                    | PENDING   | PENDING        | **ESTIMATE — NOT MEASURED**                                                                      | PENDING |

> [!WARNING]
> **Spend & cost labeling rule:** Any dollar figure reported for contribution after costs (`netIncrementalCompletedCovers × assumedCheckPerCoverCents − providerNoticeCosts − hostExceptionHandlingCost`) must be labeled **`ESTIMATE — NOT MEASURED`** unless directly reconciled against POS check totals and Resend/Twilio invoices, with all assumptions listed verbatim.

---

## 6. Decision Framework

Record **exactly one** pilot decision plus a **separate** chain-research decision after completing Section 5.

### Single-Party Pilot Decision

- **`EXPAND`** — Sample minimums met, minimum useful lift achieved on completed covers per service, initial conversion non-inferior or improved, positive net incremental covers, zero immediate stop thresholds breached, zero double assignments/unauthorized moves.
- **`ITERATE`** — No severe safety/consent defect, but operational friction (e.g., notice template clarity, eligibility filters, host UX) or fixable bug bounded performance; fix with tests and run a clean re-evaluation window.
- **`STOP`** — Any immediate stop threshold breached without a verified fixable bug, OR 95% CI upper bound falls below the minimum useful lift, OR displaced direct fills outweigh moves + original-slot backfills. Keep `time_upgrade_mode = 'DISABLED'`.
- **`INCONCLUSIVE`** — Sample minimum missed after the single allowed `+14` day extension, OR 95% CI spans both `0` and the minimum useful lift bar, OR comparison windows were contaminated (major closures, outages, config edits). Keep `time_upgrade_mode = 'DISABLED'` (inconclusive is never approval to roll out).

### Separate Chain-Research Decision

Multi-reservation chained upgrades (`A → B → C`) carry materially higher displacement, notification, and rollback complexity than single moves. Record this independently of the single-party pilot outcome:

- **`DEFER`** (default until single-party pilot reaches `EXPAND`) — Do not invest in chain-upgrade engineering while single-party lift or safety remains unproven.
- **`RESEARCH`** — Open a dedicated Phase 0 counterfactual modeling issue only after single-party pilot meets `EXPAND` with high unfilled-slot headroom that single moves cannot capture.
- **`DO NOT PURSUE`** — Single-party outcomes show low headroom or high displacement sensitivity; chained moves would compound complexity without sufficient incremental covers.

### Sign-Off Record (Complete Post-Pilot)

- **Pilot Venue ID:** `PENDING`
- **Baseline Window:** `PENDING`
- **Pilot Window:** `PENDING`
- **Single-Party Decision:** `PENDING` (`EXPAND | ITERATE | STOP | INCONCLUSIVE`)
- **Chain-Research Decision:** `PENDING` (`DEFER | RESEARCH | DO NOT PURSUE`)
- **Limiting Factors / Notes:** `PENDING`
- **Approver & Date:** `PENDING`

# Reservation Time Upgrades — Pilot Baseline & Observation Protocol

> **Tracking:** Part of `#13115` · Issue `#13117`
> **Phase:** Phase 0 — Observation only (no Guest moves, no outbound messages)
> **Implementation:** [`services/reservations/src/services/time-upgrade-observation.ts`](../../../services/reservations/src/services/time-upgrade-observation.ts)
> **Domain glossary:** [`docs/domain/ubiquitous-language.md`](../../domain/ubiquitous-language.md)

## Purpose

A preferred-time move can displace a direct Reservation that would have filled the released Table on its own. Historical no-slot search counters (`noSlotSearch`) cannot reconstruct exact Table and pacing availability at the instant each search occurred.

This protocol defines:

1. **Before any Guest is moved:** the eligibility rules, exposure denominator, observation period, minimum useful lift, sample requirements, stop thresholds, and an explicit inconclusive outcome.
2. **How opportunities are measured in observation mode:** running existing availability rules read-only against live openings as preferences arrive, recording aggregate counts and skip reasons only, with zero Reservation mutations and zero outbound messages.
3. **How outcomes are separated:** direct fills, single moves, and subsequently filled original slots are tracked in disjoint buckets so displaced demand is never double-counted as lift.

---

## Canonical Terminology

All metrics and code follow [`docs/domain/ubiquitous-language.md`](../../domain/ubiquitous-language.md):

- **Guest** — person who visits or holds a Reservation at a Venue.
- **Reservation** — confirmed time slot at a Table (`PENDING → CONFIRMED → COMPLETED | CANCELLED | NO_SHOW`).
- **Table** — physical seating unit (`AVAILABLE → OCCUPIED → DIRTY → READY → AVAILABLE`).
- **Waitlist / WaitlistEntry** — walk-in queue when the Venue is fully occupied (`waiting | notified | seated | expired | cancelled`).
- **walk-in** — same-moment Table request with no prior Reservation.
- **Deposit** — hold placed on a Guest's payment method to secure a Reservation (`pending | held | applied | refunded | partial_refunded | forfeited`).
- **Booking Widget** — public guest-facing reservation flow.
- **no-show** / `NO_SHOW` — Guest did not appear and the Venue marked the Reservation `NO_SHOW`.
- **party size** (`partySize`) — number of Guests in a Reservation or walk-in.
- **Venue** — single restaurant/hospitality location and multi-tenancy boundary.

---

## Phase 0: Observation Mode Contract

Observation mode runs before any move offer or automated move is enabled:

| Guarantee                    | Enforcement                                                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Zero Reservation mutations   | `observeTimeUpgradeOpportunities` is a pure function with no database client; returns `mutationsPerformed: 0`.                           |
| Zero outbound messages       | No email/SMS/push port is accepted; type-level `never` guards + runtime `TypeError` reject write or messaging ports; `messagesSent: 0`.  |
| Strict PII exclusion         | Output contains aggregate counts and service-period keys only. `name`, `email`, `phone`, `guestId`, `notes`, and raw keys never appear.  |
| Existing availability parity | Decisions come from the injected read-only availability evaluator representing the Venue's live rules (pacing, Tables, hours, closures). |
| Disjoint accounting          | Every opening lands in exactly one lifecycle bucket; every deduplicated preference lands in exactly one outcome bucket.                  |

---

## Pilot Eligibility Criteria

### Venue eligibility

A Venue is eligible for baseline observation (and later pilot enrollment) when all of the following hold:

1. **Stable operating hours** — no planned menu/hours overhaul or availability-config migration during the comparison window.
2. **Active Booking Widget and Waitlist** — online Reservations and `WaitlistEntry` handling are already in normal operation.
3. **Baseline demand floor** — at least 20 comparable service periods planned across the pilot window (pooled across enrolled Venues if a single Venue is smaller).
4. **Timezone integrity** — Venue `ianaTimezone` is configured so service dates match local service periods (per ADR-029; matches `end-of-service-summary.ts` and `lost-demand-report.ts`).

### Reservation & preference eligibility

| Included in eligibility / observation                              | Excluded                                                               |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `CONFIRMED` Reservation seeking a preferred-time window            | `PENDING`, `CANCELLED`, `COMPLETED`, or `NO_SHOW` Reservations         |
| Standard online **party size** within Table min/max covers         | Same-moment **walk-ins** (`WalkInRequest`)                             |
| Outside the Venue's `guestModificationCutoffHours` window          | Staff soft-limit override Reservations                                 |
| Single-move candidate (one Reservation moved to one released slot) | Chained multi-Reservation reshuffles                                   |
| Normal recurring service periods (weekday × service period)        | Holidays, private buyouts, emergency closures, and service-outage days |

> **Deposit handling note:** Reservations with an active `Deposit` (`held` / `pending`) stay out of automated moves until deposit-transfer rules are explicitly authorized in a later issue of `#13115`.

---

## Exposure Denominator & Disjoint Buckets

### Exposure denominator

The primary exposure denominator is **unique eligible preferences** within a `(venueId, serviceDate, servicePeriod)` bucket:

- Repeated searches with the same `(venueId, serviceDate, servicePeriod, partySize, preferredMinMinute, preferredMaxMinute, clientKey)` inside a **30-minute deduplication window** (`DEFAULT_SEARCH_DEDUPE_WINDOW_MS = 1_800_000`, matching `lost-demand.ts`) count **once**.
- `clientKey` is an ephemeral opaque token (e.g. per-process salted HMAC). It is used only for deduplication and is never persisted or emitted in aggregate reports.
- Raw search volume (`searches.raw`) and dropped duplicates (`searches.duplicatesDropped`) are recorded alongside the denominator (`searches.uniquePreferences`) so bot spikes or repeated reloads cannot inflate the denominator.

### Disjoint opening lifecycle buckets

Every live opening observed during a service period belongs to **exactly one** bucket:

1. **`directFills`** — filled directly through normal Booking Widget, staff, or `WaitlistEntry` demand without moving another Reservation.
2. **`unfilled`** — remained unfilled through the end of the observation window.
3. **`subsequentlyFilledOriginalSlots`** — an original time slot vacated by a single move that was later filled by another Reservation or walk-in.

Invariant:

```text
openings.total === openings.directFills + openings.unfilled + openings.subsequentlyFilledOriginalSlots
```

### Disjoint preference outcome buckets

Every unique eligible preference belongs to **exactly one** bucket:

1. **`singleMoveOnUnfilled`** — matched an eligible opening whose lifecycle remained `unfilled` (true uncontested upgrade opportunity).
2. **`wouldCompeteWithDirectFill`** — matched an eligible opening whose lifecycle was `direct_fill` (displacement-risk counterfactual; **never** counted as an incremental upgrade opportunity).
3. **`unmatched`** — did not match any eligible opening (broken down by primary reason so `sum(unmatchedReasons) === opportunities.unmatched`).

Invariant:

```text
searches.uniquePreferences
  === opportunities.singleMoveOnUnfilled
    + opportunities.wouldCompeteWithDirectFill
    + opportunities.unmatched
```

### Deterministic tie-breaking for competing requests

When multiple unique eligible preferences contend for the same live opening, observation mode resolves contention deterministically (independent of input order):

1. Earlier `observedAtMs` (FIFO fairness)
2. Smaller minute distance to preference midpoint `|opening.startMinute - (preferredMinMinute + preferredMaxMinute) / 2|`
3. Tighter **party size** fit (`opening.maxPartySize - preference.partySize`)
4. Lexicographic `tieBreakKey` (opaque correlation key; never Guest PII)

Each unique preference matches at most one opening (single move only). A preference that loses a tie-break on one opening increments `competingRequests.lostTieBreaks` and remains eligible for later openings in the same period; if no other opening matches, its final unmatched reason is `lost_tie_break`.

---

## Prospective Comparison Design

Compare **control** and **pilot** arms across matched, comparable Venue service periods (same Venue, same weekday, same service period — e.g. Friday dinner vs. Friday dinner):

- **Control arm (baseline):** normal availability rules + normal Booking Widget, staff, and `WaitlistEntry` handling. No Guest moves offered.
- **Pilot arm (post-baseline, only after Phase 0 clears):** preferred-time upgrades enabled for eligible Reservations while keeping direct fills, single moves, and subsequently filled original slots strictly separated in reporting.

### Primary comparison metrics

| Metric                           | Definition                                                                                                              | Baseline comparator                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **Completed covers per service** | Sum of `partySize` across `COMPLETED` Reservations divided by comparable service periods (`end-of-service-summary.ts`). | Control comparable service periods               |
| **Initial conversion rate**      | Confirmed Reservations divided by unique eligible preferences (`searches.uniquePreferences`).                           | Normal availability + Waitlist conversion        |
| **Net incremental covers**       | `(single moves completed + subsequently filled original slots completed) - displaced direct fills`.                     | Direct-fill counterfactual from observation mode |

> **Why gross moves are not lift:** Moving a Guest into a slot that would have filled directly yields zero (or negative) net covers unless the Guest's original slot is subsequently filled. Separating all three buckets is mandatory before claiming lift.

---

## Observation Period & Sample Requirements

| Parameter                      | Value (pre-declared before rollout)                                     | Notes                                                                     |
| ------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Phase 0 observation window     | **28 calendar days (4 full weekly cycles)** per Venue                   | Matches `lost-demand-report.ts` `DEFAULT_WINDOW_DAYS = 28`.               |
| Pilot comparison window        | **28 calendar days (4 full weekly cycles)** per arm                     | Paired weekday × service period design.                                   |
| Maximum single extension       | **+14 calendar days (to 42 days total)**                                | Allowed **only** when sample minimum is missed; no peeking for early win. |
| Min comparable service periods | **20 per arm** (pooled across pilot Venues if single Venue falls below) | Excludes closures, holidays, buyouts, and outage days.                    |
| Min exposure denominator       | **200 unique eligible preferences per arm**                             | Deduplicated inside the 30-minute window.                                 |
| Min live released openings     | **100 released-slot events per arm**                                    | Across all three disjoint opening lifecycle buckets.                      |

_Note on statistical power:_ These minimums are **pre-launch operational floors** designed to avoid reacting to a single noisy weekend. Before finalizing the pilot arm decision, compute a two-sided 95% confidence interval (stratified by weekday × service period) on completed covers per service and initial conversion.

---

## Minimum Useful Lift (Decision Bar)

To justify the operational complexity of time upgrades (notifications, host coordination, displacement risk), the pilot arm must beat normal availability and Waitlist handling by at least:

| Primary metric                   | Minimum useful lift threshold (pre-registered)                                                                                                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Completed covers per service** | **>= +1.5% relative lift** AND **>= +0.5 net completed covers per service**                                                                                 |
| **Initial conversion rate**      | **Non-inferior** (delta lower CI bound >= -1.0 percentage point) or positive lift                                                                           |
| **Displacement safeguard**       | `wouldCompeteWithDirectFill` / total single-move opportunities within acceptable backfill coverage (net covers >= 0 even in conservative backfill scenario) |

Thresholds are labeled as **pre-launch product bars** — update them only before the pilot arm begins, never after viewing pilot data.

---

## Guardrails & Operational Metrics Tracked

Track all of the following side-by-side for baseline and pilot comparable service periods:

| Guardrail metric          | Source / definition                                                                                              | Why it matters                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **No-shows**              | Count and rate of `NO_SHOW` Reservations (`status === "NO_SHOW"`).                                               | Moved Guests may forget updated times.                         |
| **Cancellations**         | Count and rate of `CANCELLED` Reservations (`status === "CANCELLED"`).                                           | Friction or mismatched expectations can trigger cancellations. |
| **Late seating**          | Count and rate seated after scheduled `startTime` (Table transition to `OCCUPIED`, cf. `golden-hour-report.ts`). | Confirms moves do not cascade delays across Table turns.       |
| **Guest complaints**      | Host/support-logged complaints per 100 seated parties.                                                           | Captures Guest frustration not visible in status counts alone. |
| **Notification failures** | Provider rejections or unconfirmed sends divided by attempted notifications (cf. `win-back.ts`).                 | A Guest must never move silently without reliable delivery.    |
| **Deposit transitions**   | Counts of `held`, `applied`, `refunded`, `forfeited` (`booking-metrics.ts`).                                     | Ensures moves do not distort Deposit outcomes.                 |

---

## Stop Thresholds (Automatic Pilot Pause)

Any breach of an **Immediate stop** threshold pauses moves and restores normal availability and Waitlist handling pending investigation:

| Condition                                            | Warning threshold           | Immediate stop threshold                             | Cadence        |
| ---------------------------------------------------- | --------------------------- | ---------------------------------------------------- | -------------- |
| Any Reservation mutation or message in Phase 0       | N/A                         | **> 0** (zero tolerance)                             | Continuous     |
| Any PII key/value in aggregate observation reports   | N/A                         | **> 0** (zero tolerance)                             | Every run / CI |
| Disjoint-bucket invariant mismatch                   | N/A                         | **Any mismatch**                                     | Every report   |
| Notification failure rate                            | > 2.0% of attempts          | **> 5.0% of attempts** (min 20 attempts)             | Daily          |
| Guest complaints                                     | +1.0 per 100 seated parties | **>= +2.0 per 100 seated parties** (or >= 3 severe)  | Weekly         |
| Late seating rate vs. matched baseline               | +3.0 percentage points      | **>= +5.0 percentage points**                        | Weekly         |
| No-show rate vs. matched baseline                    | +1.5 percentage points      | **>= +3.0 percentage points**                        | Weekly         |
| Cancellation rate vs. matched baseline               | +2.0 percentage points      | **>= +4.0 percentage points**                        | Weekly         |
| Net completed covers per service (displacement loss) | < 0 for 1 full week         | **< -0.5 covers/service across 2 consecutive weeks** | Weekly         |

---

## Pilot Outcomes (Including Inconclusive)

Exactly one of three outcomes is recorded at the end of the comparison window:

1. **Proceed / Expand**
   - Sample minimums met (no unapproved exclusions).
   - Minimum useful lift met on **completed covers per service**, initial conversion is non-inferior or improved, and net incremental covers are positive after accounting for direct fills and original-slot backfills.
   - Zero immediate stop thresholds breached.
2. **Stop / Do Not Roll Out**
   - Any immediate stop threshold breached without a verified fixable bug, **or**
   - Confidence interval upper bound lies below the minimum useful lift, **or**
   - Displaced direct fills outweigh single moves + original-slot backfills.
   - Action: keep time-upgrade moves disabled; retain observation learnings.
3. **Inconclusive**
   - Applies when **any** of the following hold after the single allowed +14-day extension:
     - Fewer than 20 comparable service periods, fewer than 200 unique eligible preferences, or fewer than 100 live released openings per arm.
     - The 95% confidence interval for net completed covers per service spans both `0` and the minimum useful lift bar (neither clear win nor clear failure).
     - Baseline and pilot periods were contaminated by major closures, POS outages, weather events, or concurrent availability-config edits.
   - **Action on inconclusive:** keep Guest moves **disabled** (inconclusive is never approval to roll out). Document the specific limiting factor (sample size, variance, or contamination) and either re-run with a clean observation window, narrow eligibility to higher-signal service periods, or archive the hypothesis.

---

## Spend Estimates & Assumptions

> [!WARNING]
> Every dollar figure in this section is an **ESTIMATE — NOT MEASURED** from POS data. Actual spend varies by Venue, daypart, and party size. Never report estimated revenue as realized revenue.

| Item                               | Value / Formula                                                    | Label                       | Source / Assumption                                                                      |
| ---------------------------------- | ------------------------------------------------------------------ | --------------------------- | ---------------------------------------------------------------------------------------- |
| Assumed average check per Guest    | Example input: `$65.00` (6,500 cents) — **configurable per Venue** | **ESTIMATE — NOT MEASURED** | Placeholder assumption for modeling only; replace with Venue POS average when available. |
| Estimated incremental revenue      | `netIncrementalCompletedCovers × assumedCheckPerCoverCents`        | **ESTIMATE — NOT MEASURED** | Computed in `compareServicePeriods` only when explicitly passed `assumptions[]`.         |
| Displacement cost sensitivity      | `displacedDirectFillCovers × assumedCheckPerCoverCents`            | **ESTIMATE — NOT MEASURED** | Upper-bound penalty if a displaced direct Reservation is completely lost (0% recapture). |
| Original-slot backfill credit      | `subsequentlyFilledOriginalSlotCovers × assumedCheckPerCoverCents` | **ESTIMATE — NOT MEASURED** | Valid only when original slot was confirmed filled after a single move.                  |
| Notification unit cost (SMS/email) | Provider rate × attempted messages (must be supplied from billing) | **ESTIMATE — NOT MEASURED** | Must be measured against Resend/Twilio invoices during pilot.                            |
| Operational handling cost          | Host minutes per exception × loaded hourly labor rate              | **ESTIMATE — NOT MEASURED** | Venue-supplied estimate; exclude from net cover counts.                                  |

**Mandatory labeling rule:** Any dashboard, report, or PR citing revenue impact from `compareServicePeriods` must keep `spendEstimate.isEstimate === true` and display the accompanying `spendEstimate.assumptions` list verbatim alongside the figure.

---

## Known Limitations

- **Observation mode is counterfactual:** A preference recorded in observation mode does not guarantee the Guest would have accepted a move offer or arrived on time. Phase 0 measures **opportunity ceiling** and **displacement risk**, not guaranteed conversion.
- **Unobserved external channels:** Phone calls or walk-in arrivals not logged in the system are invisible until entered by staff.
- **No chained moves modeled:** Only single moves are evaluated; multi-table cascades are explicitly out of scope for `#13117`.

# Process retro

Weekly retrospective on **the factory, not the product** — what blocked flow, and
what should change. Written by the `mbe-weekly-retro` routine (Sun 4:00pm PT).
Newest entry first.

Every other routine improves the code, the docs, or the artifacts. This one asks
why work got stuck. Findings here are grounded in issue/PR numbers and dates
queried during the run that wrote them; a retro that reports vibes is worse than
no retro.

---

## 2026-12-27

Window: **2026-12-21 → 2026-12-27**. Sources, all queried this run: `gh api`
(`search/issues`, `pulls`, `actions/workflows/*/runs`, `actions/runs/*/jobs`,
`actions/jobs/*/logs`), `.metrics-data/routine-liveness.jsonl` (36 batches, last
`2026-12-27T15:17Z`), `.metrics-data/stale-human-blocked.jsonl`,
`node scripts/collect-sdlc-speed.mjs --days 7 --regressions`,
`.claude/improvement-loop/log.md`, `origin/main` at `378d8a9`. The 2026-12-21
retro never ran (see Routine liveness), so this entry has no prior-week
follow-up.

**The week's story:** the whole agent fleet was down for four days
(2026-12-21 → 12-25), then came back and shipped 664 PRs. `main` broke seven
times; four of those were one cause, the `check-kb` gate.

### Routine liveness

- **Fleet outage 2026-12-20 → 12-25.** Last agent artifact before the gap:
  #12904 (2026-12-20T04:13Z); first after: #13736 (2026-12-25T01:32Z). No
  `optimize-implement-queue`, `ui-quality: ledger`, `learning-loop`,
  `mbe-auditor` or `mbe-daily-issue` PR in between. Liveness batches:
  12-21 `dark=6 late=5`, 12-22 `dark=12`, then **`paused=16` on 12-23, 12-24 and
  12-25**. The manifest `paused` flag ("Owner does not have Claude this month",
  #13088) was declared 12-20, so the detector went silent for three batches
  while the fleet was in fact still down and then partly back; it was removed in
  #13906 (12-25). #13733 (no heartbeat on #6211 for 5 days) caught it by hand.
  GitHub Actions kept running throughout: `drift-fix.yml` 7/7 and
  `metrics-collectors.yml` 7/7 daily `success`, `audit-sweep.yml` `success` 12-21,
  `stale-human-blocked.yml` `success` 12-26, and `chore(acmm): daily audit` PRs
  appeared every day 12-21 → 12-27.
- **`mbe-weekly-retro` — DARK.** Last entry before this one is 2026-12-14; the
  12-21 fire produced nothing (liveness `dark`, 326.9 h). Tracked by #14045.
- **`mbe-big-ideas` — DARK** 311.9 h: its Monday 12-21 fire fell inside the
  outage. Next fire is Mon 12-28; #14046 tracks it.
- **`mbe-weekly-improve` — ALIVE, verified by signature.** #13865
  `fix(agent-core): weekly improve 2026-12-25 — take the worktree unlink out of
the git timeout`; the log's `## 2026-12-25 — mbe-weekly-improve` entry names
  #13865. A second, hand-run fire the same day produced #13884 (also in
  signature) and #13886/#13891 log fixes.
- **`mbe-doc-rot`:** liveness `alive` (46 h), proven by heartbeat since #12604;
  no doc-rot PR exists in the window by design.
- **`mbe-daily-issue`:** one PR in seven days (#13872, 12-25), inside the outage
  tail; `alive` 23.8 h at the last batch. Not broken, but watch it.
- All other `mbe-*` routines were `alive` at the 12-27 batch. `mbe-test-prune`
  (monthly) next fires 2027-01-15.

### Blockers

`stale-human-blocked-latest.mjs --open` returned **`clean`**, measured
`2026-12-26T19:30Z`, 18 candidates considered, none stale by human touch. The
label query holds **15 open issues** (10 `blocked`, 5 `ready-for-human`), all
created 2026-12-25 → 12-27 (age ≤ 3 days). The older backlog was cleared in
the window (42 open issues total, 1 older than 12-21). No issue crosses the
7-day line. Human asks are in Escalations.

### Friction

`collect-sdlc-speed` (live this run; `mainStrict: null`, source
`unavailable`, so no strictness claim is made). 664 PRs merged:

| Class          | n   | open→merge p50 / p90 / max (min) | slowest                |
| -------------- | --- | -------------------------------- | ---------------------- |
| agent          | 476 | 13.4 / 75 / 824                  | #13767, #13453, #13825 |
| human          | 169 | 36.6 / 247 / 638                 | #13465, #13502, #12992 |
| dependabot     | 5   | 164.7 / 199.7 / 199.7            | #13016, #13017, #13020 |
| github-actions | 14  | 118.8 / 844 / 2830               | #13055, #13652, #12994 |

`ci.yml` PR runs: p50 8 min, p90 17.6 min, slowest job Container Checks
(median 6.5 min), lockfile-touching share 0. Push-to-gate p90 16.4 min against
the 15 min ADR-036 guard (`absoluteBreach: true`, tracked by #13975), but
runner-queue share fell to 7.5% from the 65% that issue recorded. `proposals`
was empty: no regression. By hand: **135 distinct PR branches** had at least
one red `ci.yml` run (1229 PR runs, 204 failed); **7 revert PRs** for broken
`main` (#13657, #13803, #13901, #13931, #14039, #14042, #14232). Slowest agent
PR #13767 (824 min); not dissected further.

### Recurring causes

Of 242 failed `ci.yml` runs (204 PR, 32 push, 6 dispatch), by cause:

- **`check-kb`, 38 runs, 16 on `main`, 4 of the 7 reverts** (#13644 rialto KB
  page stale, #13752 and #14030 dual-waitlist page stale or stamped with a
  squash-dropped SHA, #14213 same). Passes on the PR, fails on `main` after
  squash. #14233 (12-27) made `check-kb` reject a branch-only `verified` SHA and
  fixed the last instance; `main` has had no `check-kb` failure since. **Not in
  gotchas.md**: entry in the PR linked below.
- **`check-ready-label-exclusive`**, 7 job failures including revert #13901.
- **`boundaries`**, 14 (+6 combined with `check-adr-index`): real defects on
  branches.
- **Test (`rest`/hospitality)**, ~160 job failures: `register-endpoint.compat`
  (22), `*-localization` tests (es-MX, 9+9), `ui-quality-visual-specs` (9),
  `hold-payment` (7). These look like real defects on PR branches; the e2e shard
  weight test (#13914) broke `main` once (1.55× vs 1.3× bound).
- Flake: `pnpm audit` network (5), `Prepare` setup (4). Not recurring enough to act on.

### Throughput

Issues created 608 vs closed 601 in the window (daily created/closed:
20/26, 46/53, 151/143, 146/119, 78/109, 74/59, 91/85). Open issues: 42, of which
4 are `ready`; open PRs: 5. Backlog is flat-to-shrinking, not growing. The
one-week window is too thin for a trend claim; `.metrics-data` history is
shorter still.

### Top 3 changes

1. **Make `paused` expire, so a pause cannot hide an outage.** Three liveness
   batches reported `paused=16` while nothing was verified. Filed as #14296 (`ready`).
2. **Document the `check-kb` stamp rule** (4 of 7 broken-main reverts):
   gotchas PR (branch `fix/mbe-weekly-retro-kb-stamp-gotcha`, held `needs-review`, PR number below). Mechanism already enforced by
   #14233.
3. **Land the Sonnet switch** (#14127): this run reports `claude-sonnet-5-5`, which
   is what #14127's closing check asks for. No code change needed.

### Escalations

- #14165 (infra drift): edit the `MBE_CLOUDFLARE_API_TOKEN` token to add Zone
  Workers Routes Read for eat-sheet.com.
- #14177: schedule an outage window and run "Fallback: reset the existing
  password" in `docs/SECRETS.md`.
- #14115: send a real post-visit email in production and confirm it arrives.
- #14274: decide whether to complete seated bookings when the table is cleared.
- #14256: needs a live eval run of the chat prompt after midnight.
- #14127: comment and close once satisfied the 00:07Z run was Sonnet (this run was).
- Claude quota: the 12-20 → 12-25 outage was "Owner does not have Claude this
  month"; confirm the plan covers the fleet through January.

---

## 2026-12-14

Window: **2026-12-07 → 2026-12-13** (artifacts through `2026-12-14T00:20Z`).
Sources, all queried live this run: `node scripts/collect-sdlc-speed.mjs --days 7
--regressions`, `node scripts/stale-human-blocked-latest.mjs --open …`,
`RemoteTrigger list_triggers` (16 `mbe-*` triggers), GitHub REST via `gh api`
(`search/issues`, `pulls`, `issues`, `issues/*/events`, `issues/*/comments`,
`actions/runs`, `actions/runs/*/jobs`, `actions/jobs/*/logs`,
`actions/workflows/*/runs`), `.metrics-data/routine-liveness.jsonl` (batch
`2026-12-13T23:44:24Z`), `.metrics-data/stale-human-blocked.jsonl`,
`.metrics-data/process-metrics.jsonl`, `.claude/improvement-loop/log.md`, and
`origin/main` at `c82d628`.

**The week's story is that the retro's own instrument was dark.** Pass 2 — the
human-blocked backlog, the factory's throughput ceiling — produced no
measurement at all, because the collector it reads never ran before this fire.
Everything else was broadly healthy: 479 PRs merged, no week-over-week speed
regression, `main` green at the close. The one flow blocker that is still open
is `mbe-evening`, which has been firing, reporting success, and draining
nothing.

### Routine liveness

All **16** live `mbe-*` triggers are `enabled: true` with empty `ended_reason`
and `suspension_reason`. At the trigger level every `last_run` reads
`ROUTINE_RUN_STATUS_SUCCEEDED` except two benign in-flight `PENDING` runs
(`mbe-feature-drain-a`, and `mbe-weekly-retro` — this run), and
`mbe-test-prune`, which has never fired because its first fire is
`2026-12-15T17:05:35Z` (monthly on the 15th; correct, classified `pending`).
**No trigger carries a usage-limit state.**

Trigger success is not artifact success, and that is where the week's findings
are:

- **`mbe-evening` — DARK, and the week's real flow blocker.** The trigger fires
  daily and reports success: `2026-12-13T01:11:34Z → 01:14:39Z`, **3 minutes**.
  But its signature artifact is PR
  [#11750](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11750)
  `chore(metrics): optimize-implement-queue 2026-12-11`
  (`2026-12-11T01:32:56Z`) — **70.2 h** before the liveness batch, so at least
  two consecutive fires produced nothing. This was not a quiet queue: **23 open
  `ready` issues** are waiting, only 13 PRs are open (no `pr-budget`
  saturation), and `mbe-evening` has no open PR of its own, so rule 9 of the
  fix protocol did not stop it either. Tracked by
  [#12125](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12125).
- **`mbe-daily-issue` — BLOCKED** on a fresh error heartbeat (6.9 h old at the
  batch). Tracked by
  [#12126](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12126).
- **`mbe-doc-rot` — its 2026-12-11 fire produced nothing.** The trigger ran Fri
  `16:04:43Z → 16:09:21Z` and succeeded, but its signature PR (`docs: weekly rot
sweep <date>`) last appeared as
  [#11486](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11486)
  on **2026-12-08**. It still reads `alive` at 122.9 h, which is correct
  behaviour, not a blind spot: #11149 already flags a weekly routine at period +
  12 h, so this is due to file ~2026-12-16. Watch it; do not pre-empt it.
- **`mbe-big-ideas` — alive but ungoverned.** It has shipped `docs(ideas):
weekly big-ideas <date>` every Monday for 10 weeks, including
  [#11263](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11263)
  on 12-07. It has **no** `docs/routines/` prompt file, **no**
  `scripts/routines/` fragment, **zero** occurrences in
  `docs/scheduled-tasks.md`, and **zero** in `scripts/routine-manifest.mjs` — so
  the liveness sensor classified 15 routines against 16 live triggers and would
  never notice if this one died. Filed as
  [#12137](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12137).

Verified alive by artifact, not just by trigger: `mbe-morning`, `mbe-auditor`,
`mbe-ui-quality`, `mbe-learning-loop`, `mbe-hourly-fix`, `mbe-dev-speed`,
`mbe-feature-drain` (94 PRs this week), `mbe-monthly-meta-audit` (12-01),
`mbe-weekly-improve`, `mbe-weekly-retro`. Two single-day artifact gaps worth
noting but not escalating: no `chore(acmm): daily audit` dated **2026-12-11**
(#11789 was created 12-11 but titled 12-12), and no `chore(ui-quality): ledger`
dated **2026-12-12**.

**`mbe-weekly-improve` cross-check — PASSES.** PR
[#11775](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11775)
`fix(scripts): weekly improve 2026-12-11 — suppress a scheduled streak a
dispatch re-run already cleared` carries the required signature, and
`.claude/improvement-loop/log.md`'s 2026-12-11 entry names it explicitly
("**PR opened (step 2):** #11775 … closing #11774"). Not dark, credited.

**Dark-issue churn, now explained.** `mbe-weekly-improve` was filed dark **four
times in five days** (#11314 12-07, #11477 12-08, #11617 12-09, #11749 12-11)
and `mbe-doc-rot` twice (#11315, #11478). Each was closed and a fresh one filed
13–20 minutes later by the next daily run. #11617's own comments record the
cause: the **2026-12-04** fire failed with
`ROUTINE_RUN_FAILURE_REASON_USAGE_LIMIT_REACHED`, and the Owner closed it 12-10
as a usage-limit miss. That cause is historical — no trigger carries a
usage-limit state now — but the refile pattern is a standing attention tax worth
watching if it recurs.

**GitHub Actions half:**

| Workflow                  | Scheduled runs in window       | Verdict                                                                                                                                   |
| ------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `drift-fix.yml`           | 8 (12-05…12-13), all `success` | **no run on 12-07** (12-06T21:16 → 12-08T02:58); fire times span 21:16–06:35 UTC against a `17 13 * * *` cron — 8–17 h of scheduler drift |
| `audit-sweep.yml`         | 1 (12-08), `success`           | correct (weekly, Mon)                                                                                                                     |
| `metrics-collectors.yml`  | 6 scheduled + 4 dispatched     | 1 dispatched failure (run 48645130054, 12-10)                                                                                             |
| `docs-audit.yml`          | 1 (12-08), `success`           | correct                                                                                                                                   |
| `stale-human-blocked.yml` | **0 in window**                | **broken — see Blockers**                                                                                                                 |

### Blockers

**Pass 2 produced no measurement this week.** The label query (membership —
unchanged, and not what broke) returns **38 open issues**: 19 `ready-for-human`,
19 `blocked`; `needs-review`, `agent-failed` and `stealable` are all empty.

`node scripts/stale-human-blocked-latest.mjs --open <38 numbers>` returned:

```
verdict: "stale", usable: false, detectedAt: "2026-11-15T20:26:41.219Z", ordered: []
```

All 38 issues land in `unknown`. Per this pass's own rule, `stale` means there
is **no usable ordering data and the collector may be dead**, so nothing is
escalated on staleness and **every issue below is reported with age
`unknown`**. No `updatedAt` fallback was used.

Root cause, and it is the week's headline: `stale-human-blocked.yml` was
scheduled `23 15 * * 0` — Sunday 15:23 UTC — against a retro that fires Sun
23:00 UTC (PDT) or **Mon 00:00 UTC (PST)**. That is **7.6 h of margin at best**,
and GitHub starts scheduled runs 5–7 h late under load and drops them outright
(this repo's own `DEFAULT_OVERDUE_TOLERANCE_HOURS` is 12). The detector's last
run was `2026-12-06T22:24:33Z` — **itself 7 h late** off its slot — and its
2026-12-13 slot never fired at all. Its data file has had exactly **one commit
since the metrics-data branch was bootstrapped on 2026-11-24**, so the batch
this retro read is **29 days old**. Fixed in
[#12136](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12136).

Open human-blocked issues, **all age `unknown`** (see Escalations for the asks
on the `ready-for-human` set):

- `ready-for-human` (19): #12126, #12056, #12055, #12054, #12053, #12052,
  #12040, #11967, #11914, #11913, #11907, #11892, #11777, #11776, #11369,
  #10950, #10775, #10620, #10476.
- `blocked` (19): #12095, #12093, #12092, #12091, #12090, #12089, #12088,
  #12081, #12080, #12078, #12077, #12075, #12074, #12072, #12071, #12070,
  #12067, #11321, #7715. Seventeen of these are one `[Best practices N/10x]`
  chain filed 2026-12-13, blocked on their predecessors rather than on a human,
  so they are **not** escalated here.

### Friction

From `node scripts/collect-sdlc-speed.mjs --days 7 --regressions`, run fresh
this fire. **479 PRs merged.** Open-to-merge minutes, **per author class** — a
blended figure would be dominated by the `github-actions` tail and hide
everything else:

| Class          | n   | p50  | p90        | max    | 3 slowest              |
| -------------- | --- | ---- | ---------- | ------ | ---------------------- |
| human          | 156 | 21.2 | 336.8      | 830.9  | #11761, #11767, #11762 |
| agent          | 307 | 19.7 | 122.5      | 1405.4 | #11803, #11381, #11660 |
| dependabot     | 7   | 54.7 | 224        | 224    | #11293, #11294, #11319 |
| github-actions | 9   | 55.6 | **1856.7** | 1856.7 | #11773, #11872, #11752 |

`ci.yml` `pull_request` wall-clock: **770 runs, p50 6.1 min, p90 11.8 min**.
Slowest job by median duration: **`Test (Node 22, hospitality)`, 6.1 min**.
`lockfileShare: 0` — no sampled run touched `pnpm-lock.yaml`, so no cold-turbo
tax this week.

**`mainStrict` could not be measured this run.** The sensor reports `mainStrict:
null` with `mainStrictSource: "unavailable"`; the underlying `gh` call returned
`Resource not accessible by integration (HTTP 403)` because this session's token
lacks `Administration:read`. **No value is filled in.** The last recorded
measurement (`gotchas-ci-merge.md`, 2026-11-28) was _not_ strict, and on that
prior reading a `BEHIND` PR merges without an update, so `update-branch` churn
is **not** reported as a cost — but that is a 16-day-old reading, not this
run's. Re-measure with an admin token (Escalations).

**`proposals: []` — no week-over-week regression, so nothing was filed.** Worth
recording: the three `sdlcSpeed` rows of 12-06, 12-10 and 12-11 each carried a
"human PR p90 open-to-merge regressed" proposal with the identical `92.4 → …`
baseline and identical slowest PRs. Those windows overlap one another and are
not valid baselines; the fresh non-overlapping run clears the proposal.

Hand-measured, since the sensor does not cover it:

- **135 distinct PR branches went red at least once before merging** (243
  failure runs on PR branches) — roughly **28%** of the 479 merged PRs.
- **Reverts / 48 h follow-ups: 5.** #11847 is a deliberate product revert
  (merged). Four are `revert: #N (fixes broken main)`: #11858 **merged**, and
  #11350, #11956, #11959 all **closed unmerged** — main was fixed forward
  instead. Three auto-opened emergency reverts that nobody merged is CI spend
  and review attention for nothing; if it recurs, that is next week's finding.
- **Slowest PR: [#11773](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11773)**
  `chore: version packages`, `github-actions[bot]`, `changeset-release/main` →
  `main`, `2026-12-11T15:16:20Z → 2026-12-12T22:13:01Z` ≈ **30.9 h**. Why: the
  release branch is the documented zero-job failure class — every push there
  spawns ~8 bot-origin `pull_request` runs that conclude `failure` with
  `jobs.total_count == 0`, so the PR never shows a clean rollup and waits on a
  human. **65 of this week's 348 failure runs** are exactly that. #10950 tracks
  the sibling case.

### Recurring causes

**348 failure-conclusion runs** in the window. Grouped by cause, not by count:

**Noise, excluded from every rate above (65 runs).** `changeset-release/main`
zero-job runs: Secret Scan 9, CodeQL 9, CI 9, Auto Review 9, ai-attribution 8,
Rialto Visual Regression 7, PR Preview Deploy 7, Deploy Storybook 7. Documented
in `gotchas-ci-merge.md`; these cost signal fidelity, not runner minutes.

**`main`: 40 failures, and the trend is the wrong way** — 3 (12-07), 2, 4, 4, 7,
8, **12 (12-13)**. These are **five distinct causes, not one**:

1. **`scripts/component-guidance.test.ts`** (12-13, ≥3 runs) — `AssertionError:
Delete from guidance-baseline.json: Wizard: expected [ 'Wizard' ] to deeply
equal []`. A **real defect**, and a concurrency one: two PRs raced the same
   ratchet baseline hours apart — #11952 `add Wizard to the guidance baseline`
   (`c1a80b1`) against #11960 `drop Wizard from the guidance baseline now that
it has a page` (`4ee3f3b`). Auto-revert #11959 was opened, then closed
   unmerged and fixed forward. Resolved on `origin/main` (`c82d628`: `Wizard`
   absent from the baseline, `Wizard.md` present). The hazard is already
   governed by fix-protocol §2 step 7 — both PRs skipped it.
2. **`packages/agent-core/src/__tests__/tool-enforcement.integration.test.ts`**
   (12-11, ≥5 runs, 3 subtests each) — `Sandbox required but unavailable:
sandbox is enabled but dependencies are missing: socat not installed`. A
   **real defect**, an unasserted ambient dependency, exactly the class
   `gotchas-metrics.md` documents (#5527–#5531: "assert it exists where the
   script runs"). **Already fixed in-window** by #11760, #11762 and #11783 (all
   12-11); `main`'s last 7 completed `ci.yml` runs are green.
3. `scripts/__tests__/resource-audit.test.mjs` (12-12).
4. `src/routes/gen-agent-prompt.test.ts` (12-07, 12-08).
5. `src/components/availability/WeekChanges.test.tsx` (12-07).

`E2E Screenshots` on `main` failed **10 times**, clustered 12-09…12-13 (job
`Capture E2E Screenshots`). Not root-caused this fire — first candidate for next
week.

**Gotchas cross-check.** Both causes that bit twice or more are covered _in
class_ by existing entries: cause 2 by `gotchas-metrics.md`'s ambient-capability
rule, cause 1 by fix-protocol §2 step 7. `socat` appears nowhere in
`.claude/rules/`, `.github/workflows/`, `scripts/` or `docs/`, but CI now
installs it, and per `fix-protocol.md` §4b a mechanical check beats prose — so
**no new gotchas entry was opened this week**, deliberately, not by omission.

### Throughput

| Window             | Filed   | Closed  | Net     |
| ------------------ | ------- | ------- | ------- |
| 2026-12-07 → 12-13 | **446** | **370** | **+76** |
| 2026-11-30 → 12-06 | 181     | 172     | +9      |

Open issues now: **115**. PRs: 540 created, 479 merged in-window.

Direction is **growing**, and that much is real. The magnitude is not: 17 of the
19 open `blocked` issues are a single `[Best practices N/10x]` chain filed on
2026-12-13, so this week's 446 is inflated by one batch-filing event. **Two
points, one of them with a known artefact, is not a trend** — the honest reading
is "backlog grew this week", not "backlog is accelerating".

### Top 3 changes

1. **Run the stale-human-blocked collector far enough ahead of this retro to
   survive GitHub's scheduler drift.** The highest-leverage change available:
   one cron field, and it restores the factory's throughput-ceiling measurement
   for every future retro. Cron moves Sunday → **Saturday 15:23 UTC** (31.6 h of
   margin), both stale schedule comments are corrected, and
   `scripts/__tests__/stale-detector-retro-margin.test.mjs` reads both crons from
   source and fails if either moves back inside the drift window — verified red
   at 7.6 h, green at 31.6 h. →
   [#12136](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/12136)
   (held `needs-review`: `.github/**` and `docs/routines/**`).

   One sibling of the same inaccuracy survives and is **deliberately left**:
   `docs/scheduled-tasks.md:484` still reads "every Sunday 4:00pm PT (`0 23 * *
0` UTC)", which is true only under PDT — in PST, including now, 16:00 PT is
   **Mon 00:00 UTC**. It is a one-line docs correction in a non-guardrail file,
   but #12136 was already under review when it surfaced, and pushing to a PR
   mid-review cancels its CI and invalidates the verdict's head SHA. Recorded
   here so it is neither lost nor re-litigated next week; fold it into the next
   fire that touches that file.

2. **Give `mbe-evening` an unconditional heartbeat.** Root cause of the
   _detection_ half is now established: `docs/routines/mbe-evening.md` step 3
   opens the `chore(metrics): optimize-implement-queue <date>` PR **"only when a
   main-located file such as `.claude/improvement-loop/log.md` changed"** — so a
   no-op fire and a healthy quiet fire are byte-identical to the liveness
   sensor. That is the same defect #11148 fixed for the stale detector with a
   clean-pass marker row, recurring in a second collector. **Not fixed this
   fire**: it needs a `docs/routines/**` prompt change plus a live-trigger
   update, and it does not explain _why_ a 3-minute fire drains nothing with 23
   `ready` issues queued — that needs the routine session transcript, which this
   cloud session cannot read. →
   [#12125](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12125)
   (already open; transcript ask in Escalations).
3. **Bring `mbe-big-ideas` into the governed set so it can be watched.** A live,
   productive, weekly routine is invisible to every liveness check because it has
   no prompt file, fragment, catalog entry or manifest entry — the 2026-07-10
   silent-death failure mode, pre-staged. Acceptance criteria include a test that
   fails when a fragment and a prompt file do not come in pairs, so the next
   ungoverned routine cannot be added silently. →
   [#12137](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/12137)
   (filed `ready` at 00:21Z; **claimed and relabelled `in-progress` at 00:40Z**,
   19 minutes later). That claim is its own small data point: the hourly drains
   are picking work up promptly, which sharpens rather than softens the
   `mbe-evening` finding — the evening drain is dark while its siblings are
   demonstrably healthy, so the queue is not the problem.

### Escalations

Owner-only; deliberately **not** filed as `ready` issues.

1. **Apply #12136's prompt change to the live trigger.**
   `docs/routines/mbe-weekly-retro.md` is the authoritative copy of
   `trig_01VczFFpZUHi1vTdrfTauMkh`'s prompt. Once #12136 merges, change
   "Sunday 15:23 UTC" to "Saturday 15:23 UTC" on the live trigger and confirm
   with `get_trigger`.
2. **Open the `mbe-evening` session transcripts for 2026-12-12 and 2026-12-13**
   (https://claude.ai/code/routines) and say why a 3-minute fire drained nothing
   while 23 `ready` issues queued. Only the Owner can read them; without that,
   #12125 cannot be root-caused.
3. **Re-measure `main`'s branch-protection `strict` flag with an admin token**,
   or run `node scripts/main-strictness.mjs` locally. The sensor's token lacks
   `Administration:read` and returns HTTP 403, so `mainStrict` has been
   unmeasured in every Actions row.
4. **Clear the `mbe-daily-issue` error heartbeat** (#12126) — it has been
   `blocked`, not dark, since 12-13.
5. **The remaining 18 `ready-for-human` issues** (#12126 is item 4 above), each
   with the specific thing a human must do:
   - **#11892** — supply a model API key so the MCP eval can run against the live
     model, then record the baseline in ADR-052.
   - **#10775** — supply a model key _and_ a signed-in prod session so the
     chat-fills-forms kill test can run.
   - **#10950** — change the repo setting that makes `pull_request_target` runs
     fail at startup; it is a GitHub repo setting, not a workflow file.
   - **#12052, #12053, #12054, #12055, #12056** — five feature proposals
     (voice input, teammate handoff card, pre-service nudges, chat memory
     controls, per-task autonomy) awaiting a single product go/no-go.
   - **#12040** — decide whether the theme toggle moves onto the warm palette;
     it is a visual-design call.
   - **#11907** — approve a gotchas lifecycle policy (how aggressively to prune
     instruction context); the mechanics exist, the policy does not.
   - **#11913** — approve the Playwright best-practices rule set before it is
     made enforceable.
   - **#11914** — approve the golden-transcript eval suite's scope and its
     recurring model spend.
   - **#11967** — decide whether the intermittent
     `label-content-name-mismatch` axe failure blocks `Hospitality E2E` or is
     waived.
   - **#11369** — accept or reject the 2332 ms p95 on
     `GET /api/v1/venues/:id/availability/config` as a performance budget.
   - **#11776, #11777** — decide whether the `claude-cli` eval checkpoint and
     the `eval-dep-bump-js-yaml` task keep running; both have failed 3+
     consecutive runs.
   - **#10620** — approve scope for editing floor plans through AI chat,
     including the uploaded-image path.
   - **#10476** — approve deleting the legacy availability orderings once
     callers move to the pipeline.
6. **Two `blocked` issues are human-gated too**, despite not carrying
   `ready-for-human`, and will not move without the Owner:
   - **#11321** — provide Google Search Console API access for the metrics
     work.
   - **#7715** — approve the OpenTelemetry 3.0 upgrade window.

**Not re-filed, owned elsewhere:** generated-artifact drift (`drift-fix.yml`),
documentation rot (`mbe-doc-rot`), code quality (`mbe-weekly-improve`), Claude
Code config (`mbe-monthly-meta-audit`).

---

## 2026-12-07

Window: **2026-11-30 → 2026-12-06** (artifacts through `2026-12-07T00:15Z`).
Sources, all queried live this run: `node scripts/collect-sdlc-speed.mjs --days 7
--regressions`, `node scripts/routine-liveness.mjs --dry-run`, `node
scripts/stale-human-blocked-latest.mjs --open …`, `node
scripts/main-strictness.mjs`, GitHub REST via `gh api` (`search/issues`,
`pulls`, `pulls/*/files`, `issues`, `issues/*/comments`, `actions/runs`,
`actions/runs/*/jobs`, `actions/jobs/*/logs`, `actions/workflows/*/runs`,
`branches/main/protection/*`), `RemoteTrigger list_triggers`,
`.metrics-data/stale-human-blocked.jsonl`,
`.metrics-data/process-metrics.jsonl`, `.claude/improvement-loop/log.md`, and
the working tree at `8f0cc43`.

**The week's story is a ~56-hour platform outage, and the fact that both of the
factory's watchdogs were down during it.** Every `mbe-*` routine was dark from
`2026-12-03T01:28Z` to `2026-12-05T09:22Z` (recorded in
[#10950](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10950);
corroborated by `.claude/improvement-loop/log.md`'s `fired 2026-12-03, delayed
by a ~2d worker-process suspension` entry). Output collapsed to **9 PRs on
12-03 and 1 on 12-04**, against 72–83 on ordinary days. In the same week
`routine-liveness.yml` failed 4 consecutive runs and
`scheduled-workflow-health.yml` failed 5 — so for several days nothing was
watching either the routine fleet or the scheduled-workflow fleet.

The good news, and it is the real result: **the factory detected and repaired
both watchdogs by itself**, without a human and without this retro
([#10999](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10999)
closed 12-05T18:01Z,
[#11114](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11114)
merged 12-06T19:10Z). What it did _not_ catch is the outage's lasting cost:
**`mbe-weekly-improve` and `mbe-doc-rot` each lost their single weekly fire**
and nothing filed a finding, because per-routine `late` is silent by design.

Separately, and the one thing only the Owner can fix: **`pull_request_target`
has been 100% broken for 4 days** — 100 of the 100 most recent runs are
`startup_failure`.

### Routine liveness

`node scripts/routine-liveness.mjs --dry-run`, this run, 14 routines in the
manifest: **11 alive, 2 late, 1 pending** — and, importantly, **0
`unobserved`**. `mbe-test-prune` `pending` is correct (activated 2026-11-30, next
fire the 15th).

**Two routines produced nothing all week.** Both missed their only scheduled
fire, 2026-12-04, and neither is credited for it. The `late` in the table
below is the label the detector gave **at the 00:15Z read**: `late` meant "one
period missed" and a second missed period was a week away. #11152 landed at
00:39:55Z, four minutes before this entry was committed, and changed exactly
that — both now classify **`dark`** (see Top 3 item 2). Treat the column as a
snapshot of the gap, not of today's behaviour:

| Routine              | Cadence       | Last artifact                                                                                                                                    | Age | Status |
| -------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --- | ------ |
| `mbe-weekly-improve` | Fri 7:00am PT | [#10169](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10169) `fix(scripts): weekly improve 2026-11-28` (+ #10189, #10191) | 9 d | `late` |
| `mbe-doc-rot`        | Fri 8:00am PT | [#10131](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10131) / #10124 `docs: weekly rot sweep 2026-11-28`                 | 9 d | `late` |

For `mbe-weekly-improve` both halves of the required cross-check are absent: no
PR matching `<type>(<scope>): weekly improve <date>` exists after 2026-11-28,
and `.claude/improvement-loop/log.md`'s last `— mbe-weekly-improve` heading is
also 2026-11-28. So its Friday fire is **not credited**. Friday 2026-12-04
07:00 PT = 15:00Z sits inside the outage window; both routines are weekly, so
the output is **lost, not delayed** — neither re-fires until 2026-12-11.

**Nothing filed a finding about either.** `classifyRoutineLiveness()` only
escalates past `2 x periodDays` (14 days for a weekly routine), per-routine
`late` never files, and `FLEET_LATE_THRESHOLD` is 3 — exactly 2 were late, so
`fileFleetLateFinding()` wrote nothing. This retro, three days later, was the
only thing that noticed. Filed as
[#11149](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11149).

**The detector itself was down for four of those days.** `routine-liveness.yml`
failed its 12-03, 12-04, 12-05 and 12-06 scheduled runs. Root cause, from run
47676588766's log: `spawnSync gh ENOBUFS` on 7 of 14 routines (`observing
mbe-auditor failed — not classifying it this run`), leaving the script to exit
1 with half the fleet `unobserved`. Tracked as
[#11107](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11107),
fixed by [#11114](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11114)
(`exec-runner.ts` `maxBuffer` → 64 MB), merged 12-06T19:10Z — two hours _after_
the last failing run, so **the fix is unverified**; the next scheduled run is
the proof. Note the inversion against last week's finding: on 2026-11-30 the
cloud session read routines dark while Actions read them alive; this week the
cloud session observed all 14 and the Actions run could not observe 7 of them.

**The other watchdog failed 5 runs in a row** (11-30, 12-02, 12-03, 12-04,
12-05) and recovered 12-06. Root cause, from run 47544703850's log:

```
Error: Command failed: gh run list --workflow CodeQL --event schedule --limit 8 ...
could not resolve to a unique workflow; found: codeql.yml codeql
```

The repo's `codeql.yml` and GitHub's default code-scanning setup both present
as `CodeQL`, and the lookup sat inside an `Array.map`, so one ambiguous name
aborted the whole pass. Filed as
[#10999](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10999)
at 12-05T16:56Z — 2 minutes after the failure that caused it — and closed
18:01Z; the script now keys on the workflow **file**, and 12-06T16:53Z was
green. Resolved, verified, no action.

**The four Actions-half workflows below otherwise ran clean**, every scheduled
run in the window `success`. This is not a fleet-wide claim — `Chat Probe`
failed 6 scheduled runs in the same window (see Recurring causes):

- `drift-fix.yml` — succeeded 12-01 … 12-06 (6 runs, **no run on 11-30**)
- `metrics-collectors.yml` — succeeded 12-01 … 12-06 (6 runs, **no run on 11-30**)
- `acmm-regression.yml` — succeeded 11-30, 12-01, 12-03 … 12-06 (6 runs, **no
  run on 12-02**)
- `audit-sweep.yml` — 1/1, Mon 12-01; weekly, so correct — next 12-08

So each daily Actions workflow dropped exactly one day of the seven, and the
start times drift hard: `drift-fix.yml`'s `17 13 * * *` actually started
anywhere between 03:50 and 21:28. Both are the documented GitHub behaviour
(scheduled runs dropped under load, 5–7 h late starts,
`DEFAULT_OVERDUE_TOLERANCE_HOURS = 12`), so `scheduled-workflow-health.mjs`
correctly does not flag them. Recorded because a reader comparing "daily" to
six runs should not have to re-derive it.

The outage left one visible footprint the fleet _did_ file:
[#10943](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10943)
`ci-fix: routine mbe-evening is dark` on 12-04, since closed. Trigger-side
corroboration that the fleet is live now: `mbe-hourly-fix` `last_run`
`SUCCEEDED` 12-06T23:27Z, `mbe-dev-speed` `SUCCEEDED` 12-06T21:57Z.

### Blockers (human-blocked backlog)

**Ages are `unknown` this week, and that is a real answer, not a gap.**
`node scripts/stale-human-blocked-latest.mjs --open 10950,10817,10775,10476,9473,9381,10962,10684,10536,9834,9704,7715`
returns `verdict: "stale"`, `usable: false`, `detectedAt
2026-11-15T20:26:41.219Z`, so there is **no usable ordering data** and every
issue below is reported with age **unknown**, per this routine's rule. No row
was escalated on `days_stale`, and nothing was sorted on `updatedAt` (#4274).

The detector is healthy. Its 11-22, 11-29 and 12-06 runs all concluded
`success`; run 47709909168's log reads `considered 27 open candidate(s), found
0 stale issue(s), labeled 0, recorded 0 row(s)`. So the measured truth is
**nothing is human-stale** — but because the detector writes rows only for
stale issues, three clean weeks are byte-identical to a dead collector, and the
read side can only answer "I cannot tell". Fixed this fire in
[#11148](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11148)
(merged) and
[#11151](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11151)
(merged), so from next week a quiet pass dates itself and reads `clean`. The
prompt half that makes Pass 2 _use_ it is #11154 plus the Owner step #11155 —
until those land, this table keeps saying `unknown`.

Membership from the label query (`ready-for-human`, `needs-review`, `blocked`,
`agent-failed`, `stealable`) — 12 open issues, 0 `needs-review`, 0
`agent-failed`, 0 `stealable`:

| Issue                                                                                 | Filed | Labels                                        | Age     |
| ------------------------------------------------------------------------------------- | ----- | --------------------------------------------- | ------- |
| [#10950](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10950) | 12-05 | `ci-fix`, `priority:high`, `ready-for-human`  | unknown |
| [#10962](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10962) | 12-05 | `feature`, `blocked`                          | unknown |
| [#10817](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10817) | 12-01 | `meta-improvement`, `ready-for-human`         | unknown |
| [#10775](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10775) | 12-01 | `priority:high`, `ready-for-human`            | unknown |
| [#10684](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10684) | 11-30 | `enhancement`, `ready`, `feature`, `blocked`  | unknown |
| [#10536](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10536) | 11-29 | `ready`, `meta-improvement`, `blocked`        | unknown |
| [#10476](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10476) | 11-28 | `ready-for-human`                             | unknown |
| [#9834](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9834)   | 11-27 | `ready`, `blocked`                            | unknown |
| [#9704](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9704)   | 11-25 | `ready`, `blocked`                            | unknown |
| [#9473](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9473)   | 11-24 | `feature`, `priority:high`, `ready-for-human` | unknown |
| [#9381](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9381)   | 11-22 | `feature`, `blocked`, `ready-for-human`       | unknown |
| [#7715](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/7715)   | 10-26 | `dependencies`, `blocked`                     | unknown |

The specific ask for each is in **Escalations**. Four of the twelve
(#10962, #10536, #9834, #9704) are precondition-gated by their own bodies — a
dependency PR, a verification pass, a 28-run green streak, a post-cutover
window — and are waiting correctly, not neglected.

### Friction (PR flow)

From `node scripts/collect-sdlc-speed.mjs --days 7 --regressions`. Open-to-merge
minutes, **per author class** — a blended figure would hide all of this:

| Class          | n   | p50  | p90       | max    | Slowest                |
| -------------- | --- | ---- | --------- | ------ | ---------------------- |
| human          | 143 | 15.6 | **637.4** | 5457.6 | #10908, #10932, #10931 |
| agent          | 112 | 19.1 | 167.0     | 3426.7 | #10933, #10942, #11066 |
| dependabot     | 7   | 12.8 | 178.7     | 178.7  | #10735, #10728, #10722 |
| github-actions | 10  | 51.4 | 421.7     | 3271.4 | #10936, #10753, #10965 |

`ci.yml` on `pull_request`: 436 runs, wall p50 **5.6 min**, p90 **12.1 min** —
inside ADR-036's 15-minute p90 guard. Push-to-gate: 142 runs, p50 5.0, p90
11.9, queue share 3.1%. Slowest job by median: **`Test (Node 22, hospitality)`,
5.8 min**. `lockfileShare` **0** — no sampled run touched `pnpm-lock.yaml`, so
no cold-turbo-cache tax this week.

**`mainStrict` could not be measured this run.** The sensor reports
`mainStrict: null` with `mainStrictSource: "unavailable"`, and a direct read
confirms why:

```
gh api repos/.../branches/main/protection/required_status_checks
-> 403 {"message":"Resource not accessible by integration"}
```

`node scripts/main-strictness.mjs` printed `{"strictMain":true}`, but that is
its documented **fail-closed** answer to any error (ADR-027), not a
measurement — so it is not reported as one. No value is filled in. The last
real measurement on record is `main` is **not** strict (2026-11-28,
`gotchas-ci-merge.md`); on that reading `update-branch` churn is not a cost to
report, but it needs re-measuring with an admin token. **Escalated.**

**Regression, root-caused and not re-filed.** `proposals` carried one item —
human p90 `92.4 → 637.4 min` against the 2026-11-29 baseline row. It is real
and reproduced across two consecutive readings (575.7 on the 12-06 row, 637.4
today), but it is **entirely tail**: human p50 _improved_ over the same period,
23.6 → 15.6 min. All three named slowest PRs span the outage — #10931 and
#10932 opened 12-03 and merged 12-05; #10908 opened 12-02T06:39Z and merged
12-06T01:36Z (91 h), its comment thread going silent from 12-02T20:19Z to
12-05T15:19Z. #10932's stall is documented in #10950 as `no tier:* label —
tier-classifier has not run`. The cause is therefore the outage plus #10950,
both already open, so no duplicate `ready` issue was filed.

**The documented review hand-off is not the path that merges things.** This
retro's own fix PR, [#11148](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11148),
**merged 4 min 52 s after it opened — at 12-07T00:31:20Z, while its mandated
`reviewer` pass was still running.** `fix-protocol.md` §3's sequence (verdict
comment → `reviewed-merge:` + `reviewed` label → `reviewed-merge.yml` merges on
a green `CI Gate`) never ran for it. That is not an isolated slip: with
`pull_request_target` dead (Escalation 1), `reviewed-merge.yml` **cannot run at
all**, so the merges that are happening come from the Owner account plus the
`workflow_dispatch` tier workaround. `mbe-evening`'s 12-05 log recorded the same
class from the other direction — a queue PR sitting gate-eligible for ~2 days,
then merged by hand with `reviewer_verdict` recorded as `error`. It happened **three times out of three**:
[#11151](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11151)
merged 4 min 18 s after opening (pass, 9/10), and **this entry's own PR
#11156 merged 4 min 35 s after opening**, before the fact-check that produced
the Corrections below had returned. Both verdicts were
posted to the merged PRs after the fact so the audit trail and the
`queueEfficiency` review-coverage sensor are not missing them, and #11148's two
findings shipped as #11151 rather than as a push to a merged PR's branch
(#10184) — which is the one part of the protocol that did its job, since
#11148's branch was already gone.

Nothing here was under-reviewed in the end: both PRs were reviewed, and
#11151's reviewer independently reproduced the falsification it was asked to
check. But the gate ran _after_ the merge rather than before it, which is luck,
not process.

Measured by hand, what the sensor does not cover:

- **44** distinct PR branches went red on `ci.yml` at least once before
  merging (~15% of the 303 merged). The same 44 covers any failed _gating_
  workflow (CI, Secret Scan, ai-attribution, CodeQL, Auto Review, auto-label);
  **147** branches had a failed run of any kind, advisory suites included.
- **Reverts and follow-ups within 48 h: 2 of 303 (0.7%)** — #10923
  (auto-rollback of agent commit `7e31915`, merged) and #11046 (follow-ups
  from the #11036 review). #10733 (`revert: #10689`) is **not** counted: it
  closed unmerged 11 minutes after opening. Healthy.
- **Slowest PR: #10908, 91 hours.** Red on the reviewed SHA
  (`service-bootstrap` registration test), then the outage swallowed 2.5 days
  of it, then re-reviewed and merged. Not a review-capacity problem.

### Recurring causes

**430 runs concluded `failure`** in the window. Grouped by cause, not count:

| Cause                                                                                                                                                                                                       | Runs         | Documented?                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------- |
| Hospitality/app E2E + visual flake (`E2E Tests` 127, `E2E Screenshots` 58, `Apps Visual Regression` 55, `Rialto Web E2E` 22, `Rialto Visual Regression` 12, **less the 9 double-counted in the row below**) | **265**      | Yes — owned by #9834                                       |
| `changeset-release/main` bot-origin runs failing with **zero jobs**                                                                                                                                         | **72 of 73** | **No**                                                     |
| `pull_request_target` `startup_failure` — a different conclusion, so **not** part of the 430                                                                                                                | **1,269**    | Yes — #10950                                               |
| `Chat Probe` on `main`                                                                                                                                                                                      | 8            | Was #10937, closed `not_planned` 12-06 — **still failing** |
| `Scheduled Workflow Health` ambiguous workflow name                                                                                                                                                         | 5            | Fixed, #10999                                              |
| `Routine Liveness` `gh` ENOBUFS                                                                                                                                                                             | 4            | Fixed, #11114                                              |
| `CI` on `main`                                                                                                                                                                                              | 5            | —                                                          |

**`Chat Probe` is the week's second near-duplicate-issue engine.** It filed
**7 `audit` issues in 7 days** — #10778, #10915, #10939, #10946, #11033,
#11105, #11132 — all titled `Chat probe: live chat regression [<hash>]`. The
hash suffix differs every time, so no two ever dedupe; 6 are already closed and
#11132 is open. That is the same shape as the E2E cluster above (one systemic
root, N near-identical issues) and it is **not** documented in
`.claude/rules/`. Mentioned rather than fixed: the probe's own failures are
already a known `ci-fix` class, and collapsing its issue identity is a change
to a producer another routine owns.

**One watch item, deliberately not re-filed.** `Chat Probe`'s tracking issue
[#10937](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10937)
(`ci-fix`, `ready-for-human`) was closed **`not_planned`** at 12-06T21:09Z, but
the workflow failed again at 22:22Z (`schedule`) and 23:23Z
(`workflow_dispatch`) — after the close. Closing it was an explicit human
decision and `fix-protocol.md` §4 forbids re-filing anything `wontfix`, so this
is recorded here and nowhere else. If it is meant to keep failing, the
scheduled run is spending minutes on a signal nobody reads; if not, it needs
reopening.

**Genuine flake vs real defect:** the 274-run E2E/visual cluster is flake, not
defects — the advisory Hospitality E2E suite. `mbe-evening`'s 12-02 log already
identified it as _one_ systemic root spawning near-duplicate per-spec `ci-fix`
issues (88 created in 7 days), and correctly declined to promote 11 of them as
11 independent fixes. #9834 proposes making the suite blocking after 28
consecutive green PR runs; still unmet. **Owned and not re-filed.**

**The undocumented one is a finding in its own right.** Every push to
`changeset-release/main` spawns ~8 runs that end `failure` with
`jobs.total_count == 0` — no jobs scheduled, so no logs: `CI`, `ai-attribution`,
`Secret Scan`, `Auto Review`, `CodeQL`, `PR Preview Deploy`, `Deploy Storybook`,
`Rialto Visual Regression`, all at the same second on the same SHA. A full
census of all 73 failures on that branch gives **72 zero-job and 1 real** —
run 47277845694 (`CI`, 12-04T05:59Z) has 12 jobs and is a genuine failure, so
the branch is not uniformly noise. The 72 are **17% of the window's 430
`failure` runs**, but only ~2.6% of its ~16,575 runs. A further **32 runs** on
that branch sat at `action_required`, which is how the 12-03 and 12-04 pushes
failed instead. Zero-job failures per day run 8 on 11-30, 8 on 12-01, 8 on
12-02, 1 on 12-04, 23 on 12-05 and 24 on 12-06, and the class appears
nowhere in `.claude/rules/`. The signature is now documented in the
`needs-review` PR linked under Top 3; the cause is a repo setting, so it is
also **Escalated**. It costs no runner minutes (zero jobs) — it costs the
fidelity of every failure signal that reads run conclusions.

### Throughput

|                      | This window   | Prior window (2026-11-30 retro) |
| -------------------- | ------------- | ------------------------------- |
| Issues filed         | 181           | 555                             |
| Issues closed        | 175           | 544                             |
| PRs created / merged | 320 / **303** | — / 653                         |
| Reverts merged       | **1**         | 1                               |

**The backlog is flat** — 181 filed against 175 closed, net +6, with **37 open
issues** and a `ready` queue of **5**. That is a healthy steady state, not a
growing debt.

Throughput is nonetheless **~46% of the prior week's**, and the daily shape
says why it is the outage rather than a slowdown:

|              | 11-30 | 12-01 | 12-02 | 12-03 | 12-04 | 12-05 | 12-06 |
| ------------ | ----- | ----- | ----- | ----- | ----- | ----- | ----- |
| PRs created  | 75    | 72    | 39    | **9** | **1** | 41    | 83    |
| Issues filed | 36    | 51    | 13    | **2** | **4** | 49    | 26    |

12-06's 83 PRs is the window's high-water mark, so capacity recovered fully.
Two points of `sdlcSpeed` history either side of an outage do not make a trend;
no trend is claimed.

### Top 3 changes

1. **A clean stale-detector pass is no longer indistinguishable from a dead
   collector** — [#11148](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11148),
   **merged** 12-07T00:31:20Z (TDD, RED-first on both sides; reviewer pass
   8/10), plus [#11151](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11151)
   carrying the reviewer's two findings. Turns this retro's Pass 2 from "12
   issues, age unknown" into a measured "0 stale of 27 considered". Highest
   leverage of the three: ~40 lines, and it repairs a measurement every future
   retro depends on. **Still inert end to end** until Escalation 4 lands — the
   Pass 2 prompt enumerates the old verdict set.
2. **A weekly routine can lose a full week of output with nothing filing a
   finding** —
   [#11149](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11149),
   filed `ready` and **already drained**: `mbe-feature-drain` claimed it within
   12 minutes and opened
   [#11152](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11152),
   which adopts exactly the acceptance criteria as written — a `periodDays >= 7`
   routine past period + 12 h (reconciled against
   `DEFAULT_OVERDUE_TOLERANCE_HOURS`, as the issue asked) classifies `dark`
   through the existing dedup/auto-close path, daily routines and the
   fleet-late path unchanged, and 7 d 40 min still reads `late`. **#11152
   merged at 12-07T00:39:56Z and the gap is verified closed**: with
   `WEEKLY_OVERDUE_TOLERANCE_HOURS = 12` live on `main`, re-running
   `node scripts/routine-liveness.mjs --dry-run` reports `mbe-weekly-improve`
   and `mbe-doc-rot` as **`dark` / `would-create`** instead of silent `late`,
   so the next scheduled pass files a finding for each. The case that exposed
   the gap is the case that now trips it.
   Filing rather than fixing was deliberate — the tolerance is a judgment call
   and a wrong one makes the fleet's only watchdog noisy — and writing the
   criteria out properly is what let another routine finish it in minutes.
3. **`changeset-release/main`'s 72-failure-per-week signature is documented,
   and Pass 2 learns the new `clean` verdict** —
   [#11154](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11154),
   held **`needs-review`**. Both edits are guardrail paths
   (`.claude/rules/**`, `docs/routines/**`), so a reviewer is deliberately not
   the only check on them. Without the second half, #11148's fix stays inert;
   the Owner-only live-trigger step after it is
   [#11155](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/11155).

### Escalations

Only the Owner can act on these. None is filed as `ready` — an agent cannot
change a repo setting or grant a token scope.

1. **#10950 — `pull_request_target` is 100% broken, now ~4.1 days.** 100 of the
   100 most recent runs are `startup_failure`; the newest is `Merge Queue` at
   12-07T00:11Z. **Ask: open Settings → Actions → General and check "Fork pull
   request workflows" / "Require approval", then Settings → Billing for a
   reached spending limit.** Worth checking whether the same visit explains the
   `changeset-release/main` zero-job failures (item 3) — both are
   privileged/bot-token run classes failing before any job is scheduled, while
   ordinary `pull_request` runs succeed. Fresh evidence was added to the issue
   this run, including the correction that merges _are_ now flowing via a
   `workflow_dispatch` workaround that **no cloud routine can use** — it needs
   `actions: write`. Measured over the window: `tier-classifier.yml` saw
   **196** `pull_request_target` `startup_failure` runs against **104**
   successful and **25** cancelled `workflow_dispatch` runs;
   `reviewed-merge.yml` saw **98** startup failures.
2. **`main`'s `strict` flag cannot be read by any automation here.** Both the
   sensor and a direct `gh api` call get `403 Resource not accessible by
integration`; `main-strictness.mjs` answers `true` only by failing closed.
   **Ask: run `node scripts/main-strictness.mjs` locally with an admin token
   and record the result**, so ADR-016/ADR-023's update-branch cost model stops
   resting on a 9-day-old measurement.
3. **`changeset-release/main`: ~8 zero-job `failure` runs on every release-PR
   push.** **Ask: confirm whether workflow runs on `github-actions[bot]`-opened
   PRs require approval in Settings → Actions → General, and either exempt them
   or stop the workflows triggering on that branch.**
4. **#10817 and #11155 — two routine-prompt changes waiting on a live-trigger
   edit.** Owner-only by construction: a RemoteTrigger's prompt can only be
   edited at claude.ai. #10817 covers #10812's changes to four triggers;
   #11155 is new this run and covers `mbe-weekly-retro`'s Pass 2 `clean`
   handling, without which #11148's merged fix stays inert. **Ask: merge
   [#11154](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/11154),
   then apply the prompt to `trig_01VczFFpZUHi1vTdrfTauMkh` with
   `update_trigger` passing only `prompt`, and verify with `get_trigger`** —
   never a full `job_config`, which deleted this routine's whole prompt once on
   2026-07-31.
5. **#10775 and #9473 — the chat-fills-forms and onboarding kill tests need a
   production run.** Both need a model key and a signed-in session; this
   environment has no egress to production (#2920). **Ask: run both against
   prod and record the decision in the issues.**
6. **#10476 — switch availability callers to the pipeline and delete the legacy
   orderings.** Filed `ready-for-human` 11-28. **Ask: confirm the legacy
   orderings have no remaining external consumer, then it can be relabelled
   `ready` for an agent.**
7. **#9381 — chat-first onboarding under a cost ceiling.** `blocked` +
   `ready-for-human` since 11-22, and gated on #9473's kill test above.
   **Ask: set the cost ceiling, or veto the feature.**
8. **#7715 — OpenTelemetry 3.0 upgrade**, `blocked` since 10-26 and the oldest
   item in the backlog. **Ask: decide whether to take the breaking upgrade this
   quarter or close it `wontfix`.**

Not re-filed, owned elsewhere, mentioned and moved past: the 274-run E2E/visual
flake cluster (#9834), `queueEfficiency.review_coverage_trend` (#10536, already
tracked and awaiting the next `optimize-implement-queue` verification), and the
two routines missing from `docs/scheduled-tasks.md`'s catalog **table** —
`mbe-hourly-fix` and `mbe-dev-speed`, the window's two most productive routines
at 52 and 30 PRs, which have prose sections at lines 611 and 635 and
`scripts/routines/*.json` fragments but no catalog row. That is documentation
rot and belongs to `mbe-doc-rot`.

### Corrections (2026-12-07, after this entry merged)

This entry was fact-checked by the `reviewer` subagent **after** PR #11156 had
already merged (4 min 35 s after opening — see Friction). It returned
**flag, 4/10** with six numbers wrong. Every one is corrected in place above
and re-verified here against primary sources; the wrong values are kept below
so the record shows what was published.

**One methodology error caused four of the six.** `GET /actions/runs`
`total_count` **caps at 2500** — it returns exactly 2500 for a single day and
for a whole calendar year alike — and a single `per_page=100` page is not a
total. I read both as measurements. That is the same class of mistake this
routine exists to catch: an artifact of the instrument reported as a reading.
Now in `.claude/rules/gotchas-ci-merge.md` via #11154.

| Claim as published                                                     | Correct, re-measured                                                              | How                                                                                                                        |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| "429 failed runs out of **2500**" (implying a 17% window failure rate) | 430 `failure` runs of **~16,575** — **~2.6%**                                     | `total_count` summed over 6-hour sub-ranges, none saturating                                                               |
| PRs merged **272**                                                     | **303**                                                                           | `search/issues?q=type:pr merged:2026-11-30..2026-12-06`; 272 was `collect-sdlc-speed.mjs`'s **sample size** (143+112+7+10) |
| `pull_request_target` **"100/100"**                                    | **1,269** in the window; **1,315 of 1,315** for 12-03..12-07                      | a 100-run page was reported as a class size                                                                                |
| `action_required` **11**                                               | **32**, all on `changeset-release/main`                                           | `status=action_required` `total_count`                                                                                     |
| dispatch workaround **35 success / 13 cancelled**                      | **104 / 25**; plus 196 `tier-classifier` and 98 `reviewed-merge` startup failures | per-workflow `total_count`, not one page                                                                                   |
| #11148 merged **9 minutes** after opening                              | **4 min 52 s** (00:26:28Z → 00:31:20Z)                                            | 9 min was open → verdict comment                                                                                           |

Five further quality defects, also corrected above: the 274-run flake cluster
double-counted 9 `Rialto Visual Regression` runs that are also in the 72
(**265** disjoint); the zero-job claim was generalised from a biased
`head -14` sample, when a full census of all 73 gives **72 zero-job and 1
real** (run 47277845694, `CI`, 12 jobs); the "Reverts 2" row counted #10733,
which **closed unmerged**, so only **1** revert merged; #10684's `ready` label
was dropped from the Blockers table; and "the Actions half otherwise ran
clean" read as fleet-wide when `Chat Probe` failed 6 scheduled runs.

Two figures were **not** confirmed. The reviewer reported `tier-classifier`'s
`pull_request_target` startup failures as 478 and the flake cluster as 266; my
own re-measurement gives **196** and **265**. Where we disagreed I used my
measurement, not its number.

What held up unchanged: the entire `mainStrict` section, the Actions-half
dailies, the stale-detector reproduction, the routine-liveness artifacts and
11/2/1 split, every per-day PR and issue count, the prior-window quote, the
sdlcSpeed baselines, and all eight escalation asks.

---

## 2026-11-30

Window: **2026-11-23 → 2026-11-29** (artifacts through `2026-11-30T00:05Z`).
Sources, all queried live this run: `node scripts/collect-sdlc-speed.mjs --days 7
--regressions`, `node scripts/stale-human-blocked-latest.mjs --open …`, `node
scripts/routine-liveness.mjs --dry-run`, `node scripts/main-strictness.mjs`,
GitHub REST via `gh api` (`search/issues`, `pulls`, `issues`, `issues/*/timeline`,
`issues/*/comments`, `actions/runs`, `actions/workflows/*/runs`,
`actions/runs/*/jobs`), `RemoteTrigger list_triggers`,
`metrics/routine-liveness.jsonl`, `metrics/stale-human-blocked.jsonl`,
`metrics/process-metrics.jsonl`, `metrics/eval-reports.jsonl`,
`.claude/improvement-loop/log.md`, and the working tree at `e9bfe7a`.

**The week's story is that the factory ran clean and its instruments did not.**
Throughput was flat and healthy — 555 issues filed / 544 closed, 653 PRs merged,
one merged revert — and every one of the 13 catalog routines produced its
expected artifact on every day of the window. But two of the three measurements
this retro depends on were lying. `routine-liveness.mjs` reported **7 of 13
routines dark** from this cloud session while the authoritative Actions run 35
minutes earlier recorded all 13 alive; and the SDLC-speed sensor was about to
file a `ready` issue for a +277% "regression" that is one Dependabot bump in a
four-PR sample. Both are fixed in this fire ([#10660](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10660),
[#10659](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10659)).
The third instrument, `main`'s `strict` flag, still cannot be read at all.

Separately, and the one thing only the Owner can fix: **`mbe-weekly-improve`
fired three times in a seven-day window, twice concurrently**, and paid for the
same 52-minute eval suite twice.

### Routine liveness

All **13** catalog routines alive, every day of the window. Verified from
`metrics/routine-liveness.jsonl` — the detector's own rows, written by
`routine-liveness.yml` in Actions, which ran and succeeded 7/7 days — rather
than from this session's run of the same script, for the reason in Finding 1.

- **Zero non-`alive` rows** across `2026-11-23 → 2026-11-29`
  (`jq 'select(.detected_at>="2026-11-23") | select(.status!="alive")'` → empty).
- Rows per daily pass: 11 on 11-23…11-27, then 13 on 11-28 and 11-29 as
  `mbe-dev-speed` (created 11-27T22:58Z) and `mbe-hourly-fix` (created
  11-28T05:07Z) joined the manifest.
- Latest pass `2026-11-29T16:54:53Z`: 13/13 alive, artifact ages 0.3 h
  (`mbe-hourly-fix`) to 35.9 h (`mbe-monthly-meta-audit`).

Corroborated independently where it was cheap to do so: `mbe-hourly-fix`'s
trigger `last_run` is `SUCCEEDED` at 11-29T23:27Z and `mbe-dev-speed`'s at
11-29T21:57Z; in-window PR titles carry 124 `mbe-feature-drain`, 37
`mbe-hourly-fix`, 33 `mbe-dev-speed`, 7 `chore(ui-quality): ledger` and 7
`chore(acmm)` matches.

The Actions half ran and succeeded on schedule for every run in the window:
`drift-fix.yml` 7/7 daily, `metrics-collectors.yml` 7/7 daily (plus one
dispatch), `routine-liveness.yml` 7/7 daily, `audit-sweep.yml` once (Mon 11-24),
`stale-human-blocked.yml` once (Sun 11-29).

**`mbe-weekly-improve` — credited, not dark.** Both the title signature and the
log entry check pass:

| Fire                                           | Signature-conformant PR                                                                                                                                                                       | `.claude/improvement-loop/log.md`                                          |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Fri 2026-11-27T15:30Z (07:30 PT, on cron)      | [#9925](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9925) `fix(scripts): weekly improve 2026-11-27 — report an unverifiable repo-audit check as UNVERIFIED, not PASS` | `## 2026-11-27 — mbe-weekly-improve`                                       |
| Sat 2026-11-28T05:10Z (Fri 21:10 PT, off cron) | [#10169](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10169) `fix(scripts): weekly improve 2026-11-28 — resolve a workflow's last-change date in a shallow clone`      | `## 2026-11-28 — mbe-weekly-improve`, which names #10169 in its first line |

That second row is the problem, not the proof — see Escalation 1.

### Blockers (human-blocked backlog)

**12 open issues** carry `ready-for-human`, `needs-review`, `blocked`,
`agent-failed` or `stealable`. `agent-failed` and `stealable` are both empty.

**Every one is reported with age `unknown`.** `node
scripts/stale-human-blocked-latest.mjs --open …` returned
`verdict: "stale", usable: false`, with the latest batch dated
`2026-11-15T20:26:41Z` — 14 days before this retro. Per this routine's own
rule, a stale batch is not evidence of anything and its rows must not be
escalated, so no age is claimed for any issue below and `updatedAt` was not
consulted.

That staleness is genuine, not a broken detector. `stale-human-blocked.yml`
ran and succeeded on 11-22 and 11-29 and wrote no rows both times, because
nothing crossed its 14-day `last_human_touch_at` threshold. Spot-checked
against the oldest candidate, #7715 (open since 2026-10-26, last recorded
`last_human_touch_at` 2026-10-31): it carries substantive comments on 11-16,
11-20, 11-25 and 11-26, none bearing the `<!-- mbe-automation -->` marker, so
its clock legitimately reset to ~3 days at the 11-29 run.

| Issue                                                                                 | Labels                                 | The specific thing a human must do                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#10637](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10637) | `ready-for-human`, `audit`             | Decide whether the three `gen-error` production chat failures (availability, reservations, guest-search) are a rollback or a forward fix, then say which — this is a live guest-facing regression found by the daily probe. |
| [#10620](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10620) | `ready-for-human`, `feature`, `size:l` | Approve or cut the scope of chat-driven floor-plan editing plus image-to-tables, and confirm it may depend on #9381's typed-patch mechanism.                                                                                |
| [#10609](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10609) | `ready-for-human`                      | Decide whether to raise `reservations-api`'s connection-pool cap above 3 — it needs re-dividing the pooler's 15 session slots across three services (#9948) or paying for more, which is a money/capacity call.             |
| [#10476](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10476) | `ready-for-human`, `area:reservations` | Confirm the shadow-mode mismatch log is clean, which is the stated precondition for deleting the legacy orderings.                                                                                                          |
| [#9944](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9944)   | `ready-for-human`, `feature`           | Choose the final information architecture for one merged Availability section (the issue quotes the Owner's intent but no decision).                                                                                        |
| [#9381](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9381)   | `needs-review`, `blocked`, `size:l`    | Set the cost ceiling for chat-first onboarding and review the open PR — the ceiling is a policy number no agent can pick.                                                                                                   |
| [#10536](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10536) | `blocked`, `ready`                     | Nothing: correctly waiting on a successful `metrics-collectors.yml` run to verify #10564. Clock-blocked, not human-blocked.                                                                                                 |
| [#10408](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10408) | `blocked`, `ci-fix`                    | Decide whether ADR-036's 15-minute `CI Gate` p90 target is still the target, given it has been breached all week (p90 72.6 min this run) and `mbe-dev-speed` is already working it.                                         |
| [#9834](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9834)   | `blocked`, `ready`                     | Approve making Hospitality E2E a blocking check, accepting that it will block merges when red.                                                                                                                              |
| [#9704](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9704)   | `blocked`, `ready`                     | Nothing yet: gated on #9701/#9702 merging plus 14 quiet days. Clock-blocked.                                                                                                                                                |
| [#9670](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/9670)   | `blocked`, `ready`                     | Run `kb.py harvest <main checkout> --days 14` from a **local** session on or after 2026-12-05 — a cloud routine cannot reach the transcripts.                                                                               |
| [#7715](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/7715)   | `blocked`, `dependencies`              | Nothing: blocked upstream on `@langfuse/otel`, re-measured 11-26. Being groomed weekly and correctly parked.                                                                                                                |

Honest read: of the 12, **six are real human decisions** (#10637, #10620,
#10609, #9944, #9381, #9834), two are confirmations (#10476, #10408) and four
are correctly waiting on a clock or an upstream release, not on a person.

### Friction (PR flow)

From `node scripts/collect-sdlc-speed.mjs --days 7 --regressions`, run live this
fire (it completed in ~13 minutes; the fallback `sdlcSpeed` row in
`process-metrics.jsonl` was not needed, and agrees with it to within a day's
drift). **Per author class, never blended:**

| Class          | Merged | p50    | p90     | max     | 3 slowest             |
| -------------- | ------ | ------ | ------- | ------- | --------------------- |
| human          | 206    | 23.4 m | 87.2 m  | 42.9 h  | #9435, #9640, #9406   |
| agent          | 328    | 22.6 m | 91.6 m  | 13.5 h  | #9865, #9872, #9886   |
| dependabot     | 4      | 36.5 m | 174.3 m | 174.3 m | #9455, #9450, #9451   |
| github-actions | 23     | 57.6 m | 416.1 m | 12.0 h  | #9530, #10073, #10247 |

Human and agent classes are **indistinguishable** on both p50 (23.4 vs 22.6 min)
and p90 (87.2 vs 91.6 min) across 534 merged PRs. That is the healthiest signal
in this retro: review and merge latency does not depend on who wrote the PR.
The `github-actions` tail (p90 416 min) is the one real outlier, and a blended
p90 would have hidden it.

`ci.yml` pull_request wall-clock: **639 runs, p50 13.0 min, p90 74.2 min.**
Push-to-`CI Gate`: 122 runs, **p50 12.4 min, p90 72.6 min**, queue share 11.8%,
`absoluteBreach: true` against ADR-036's 15-minute p90 target. Slowest jobs by
median: `Test (Node 22, hospitality)` 6.7 min, `Test (Node 22, rest)` 3.4 min,
`Dependency Sync` 2.5 min. `lockfileShare: 0` — no cold-turbo-cache lockfile
churn in the sample, so the p90 tail is not cache misses.

**`mainStrict` could not be measured, and no value is asserted.** The sensor
reports `mainStrict: null` with `mainStrictSource: "unavailable"`.
Re-measuring per this routine's instruction did not resolve it:
`node scripts/main-strictness.mjs` printed `{"strictMain":true}`, but the
underlying call answers `403 Resource not accessible by integration` for this
session's token, and ADR-027 has that script treat any error as `strict` — so
its `true` is the fail-closed default, not a measurement. The last trustworthy
reading is `gotchas.md`'s `false` (measured 2026-11-28). Because `strict` is
unknown, **no `gh pr update-branch` N-squared tax is reported this week**;
claiming one would require the `true` this run cannot establish. See Escalation 2.

Measured by hand, what the sensor does not cover:

- **PRs red at least once before merging:** at least **70** distinct PR branches
  had a failing `CI` run, and at least **187** had some failing workflow run,
  against 653 merged PRs — so ≥11% went red on `CI` and ≥29% went red somewhere.
  These are **lower bounds**: 917 runs failed in the window and this sample read
  500 of them.
- **Reverts and 48-hour follow-ups:** **one** merged revert,
  [#10576](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10576)
  (`revert: #10572 (fixes broken main)`, merged 8 minutes after opening). Three
  further revert PRs were opened and **abandoned unmerged** — #9982 (`revert:
#9886`), #9592 (`revert: #9579`) and #10080 (`revert: auto-rollback agent
commit b848006`) — i.e. `main` was fixed forward instead. That is the same
  shape as last week's spurious #9218, and it is cheap: a revert PR opened
  against an innocent change and closed 15 minutes later costs a CI run and a
  reader's confidence, not a regression.
- **Slowest PR: [#9435](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/9435)**
  (`feat(acmm): Claude stands in for Copilot; make the governance doc true`),
  opened 11-23T05:06Z and merged 11-25T00:00Z — **42.9 hours**, the human class's
  max and 29x its own p50. It is a governance-document change, i.e. exactly the
  class of PR that waits on a human reading rather than on CI.

**Regression proposals:** the sensor returned one, and it is noise — see
Finding 2. Root-caused and fixed rather than filed.

### Recurring causes

**917 workflow runs failed** in the window. Grouped by cause from a 500-run
sample (54%), not by count alone:

| Cause                                                                                                                    | Runs (sample) | Genuine defect or noise?                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------ |
| Pixel-baseline churn — `Apps Visual Regression` 143, `E2E Screenshots` 51, `Rialto Visual` 9, `Visual Baseline Regen` 11 | **214 (43%)** | Mostly **expected churn**, already documented                                                                      |
| E2E — `E2E Tests` 81, `Rialto Web E2E` 39                                                                                | 120 (24%)     | Mixed; `e2e.yml` is advisory and red is normal (#9834)                                                             |
| `CI`                                                                                                                     | 91 (18%)      | Real; failing jobs were `CI Gate` 9, `Test (Node 22, rest)` 6, `Build` 3, `Static Checks` 2 across 12 sampled runs |
| Everything else (`ai-attribution`, `Secret Scan`, `CodeQL`, deploys, …)                                                  | ~75           | Long tail, no single cause ≥10                                                                                     |

The visual family is the dominant cause by a wide margin, and it is **already
in `gotchas.md`** in three separate entries (Linux-runner-specific baselines, a
shared primitive's `line-height` flipping ±1px baselines elsewhere, and cloud
routines being unable to regenerate them). Nothing new to document. It is worth
recording the scale the gotcha implies in practice: `Visual Baseline Regen` was
dispatched **~36 times in 48 hours** on 11-28/11-29, succeeding 25 times and
failing 11 — the remedy path works, it is just being exercised constantly.

**No undocumented cause bit twice or more.** Each recurring cause this week maps
to an existing `gotchas.md` entry or to an open issue, so **no new gotchas entry
is proposed and no gotchas PR was opened**. The one candidate — that
`gotchas.md`'s pipefail warning is written about workflow `run:` blocks when it
applies just as much to a routine verifying its own gates (it bit
`mbe-weekly-improve` three times on 11-28, per its log entry) — belongs to
whoever lands the next `.claude/rules/**` change; this fire honoured the rule
by reading every gate exit code unpiped, and says so in both fix PRs.

**The #6125 cloud-merge denial recurred, and is not an escalation.** The
2026-11-29 `mbe-evening` fire took [#10518](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10518)
to a green `CI Gate` and a 9/10 review, then had its plain
`gh api -X PUT …/merge` call denied as `[Destructive or Unwanted Actions]` — a
second observed instance of the trap, under a classification other than the
documented `[Merge Without Review]`. No ask attaches: the Owner merged #10518
by hand at **2026-11-29T01:45:12Z**, 34 minutes later, and #9470 is closed
`completed`. Recorded because it remains the binding constraint on any cloud
routine merging its own work, and because it is already in `gotchas.md`.

Two corrections were made to this entry after review, and the second is a
process finding in its own right. **The factory fixed one of this retro's own
findings while the retro was still being written:** #10661 was filed at
00:31Z, claimed by a worker within the hour, and closed `completed` at
00:49:49Z by #10663 — so an escalation asking the Owner to decide it was stale
18 minutes after it was drafted. Nothing went wrong there; it is how the fix
protocol is supposed to work. The lesson for this routine is narrower: **an
escalation must be re-verified against live state at merge time, not only at
drafting time**, because a fire that takes an hour to write up can be
overtaken by the hourly routines it is reporting on.

The first correction: an earlier draft listed "merge
#10518 by hand" as an escalation. That was wrong — it restated the
`mbe-evening` log's "parked awaiting a human merge" instead of re-querying the
PR, which had merged 34 minutes after that log was written. The same slip is
what `CLAUDE.md`'s "trust live output" rule exists to prevent, and it is worth
naming in the retro that reports on process: **a routine's own log entry is a
snapshot, not current state.** The push notification for this fire went out
carrying the stale ask.

Two caveats on this pass, stated rather than hidden: the sample is 54% of
failures, and `/idea-to-prod:knowledge-base`'s transcript harvest is local-only,
so it did not run here.

### Throughput

| Measure             | Count  |
| ------------------- | ------ |
| Issues filed        | 555    |
| Issues closed       | 544    |
| Open issues now     | **34** |
| PRs created         | 673    |
| PRs merged          | 653    |
| PRs closed unmerged | 20     |

**The backlog is flat, not growing** — 544 closed against 555 filed is a 98%
closure rate, and 34 open issues against 555 filed in one week is a queue that
clears in under a day. Zero PRs created in the window are still open.

Trend claim withheld: this is one week's pair of counts. `process-metrics.jsonl`
holds only 9 `sdlcSpeed` rows (2026-10-15 → 11-29) and the data was recreated on
2026-07-30, so two points do not make a direction. What can be said is that the
week's own numbers are balanced and the open queue is small.

### Top 3 changes

Both instrument fixes were root-caused and fixed in this fire per
`docs/routines/fix-protocol.md`; the third is a policy call the protocol holds
for the Owner, so it is filed with self-contained acceptance criteria.

1. **The routine-liveness detector was blind in every cloud session** —
   [#10660](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10660)
   (fix, reviewed, handed to `reviewed-merge.yml`). `issueView`'s REST comment
   fetch was capped at 100, and GitHub returns issue comments oldest-first, so
   on heartbeat issue #6211 (**1197 comments**) it returned 2026-10-13…10-19 —
   six weeks stale. Every heartbeat-signature routine therefore read `dark`.
   Run without `--dry-run` it would have filed 7 false
   `ci-fix: routine X is dark` issues. Highest leverage of the three: this is
   the detector that exists because the fleet once died for 19 days unnoticed,
   and a detector that cries wolf on 7 of 13 routines is one nobody reads.
   Verified end-to-end — same command, same session, after the fix: 13/13 alive.
2. **The SDLC-speed sensor filed regressions off four-PR samples** —
   [#10659](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10659)
   (fix, reviewed 9/10, handed to `reviewed-merge.yml`). `detectSdlcRegressions`
   gated only on a non-zero baseline, so the dependabot class (n=4, where p90
   **is** max) proposed a +277% regression off #9455, one grouped bump of 42
   production dependencies. Now both weeks must clear
   `MIN_CLASS_P90_SAMPLE = 10`. Replayed over all 9 recorded rows: 6 of 8
   historical proposals survive, and the 2 suppressed are both dependabot at
   n≤5. A `ready` issue for a statistical artifact burns a worker; this stops
   that recurring every week a class is thin.
3. **A reserved label on an unrelated issue stalls the whole `mbe-ui-quality`
   routine** — [#10661](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10661)
   (filed `ready`+`meta-improvement`; **fixed in
   [#10663](https://github.com/mattbutlerengineering/mattbutlerengineering/pull/10663)**,
   merged 2026-11-30T00:49:47Z, 15 minutes after filing). Filed rather than
   fixed here because the remedy is a policy call about a fail-closed guard's
   contract; #10663 took remedy (b) in code plus remedy (a)'s documentation
   half, and it holds the acceptance criterion that mattered — a **closed**
   issue whose title is not finding-shaped is now ignored, while an **open**
   one, or a closed one whose key is merely taken or stale, still blocks and
   still escalates. The guard stayed fail-closed where the state is genuinely
   ambiguous. This had happened **four times in five weeks** (#7477, #7908,
   #8959, #10577). On 11-29 the fire captured and
   judged all 39 due routes and filed nothing because five closed `feat(rialto):
restyle …` issues (#10523–#10527) carried `ui-quality`, applied by the
   decompose session at creation (timeline: 01:36:10Z, same second as `ready`
   and `area:rialto`). Each recovery is Owner-only. The guard is working as
   designed; the defect is that a machine-consumed label is reachable by any
   agent as a topical one.

### Escalations

Only the Owner can act on these. Not filed as `ready` — an agent cannot edit a
live trigger, mint an admin token, or make a product call.

1. **`mbe-weekly-improve` fired three times in seven days, twice concurrently —
   fix its RemoteTrigger.** Its cron is `CRON_TZ=America/Los_Angeles 0 7 * * 5`
   (Fri 07:00 PT), and it fired on-cron Fri 11-27T15:30Z, then **twice more**
   around Sat 11-28T04:47–05:50Z. Independent evidence of the concurrency, not
   just the routine's own narrative: `metrics/eval-reports.jsonl` holds **two**
   rows dated 2026-11-28 (`eval-1147` and `eval-1406`); the branch
   `chore/mbe-weekly-improve-log-2026-11-28` already existed on the remote when
   the second fire went to push it; and both #10189 and #10191 were opened
   minutes apart for the same log entry, with **#10189 abandoned unmerged**.
   The cost was real: the ~52-minute eval suite ran twice on plan quota for the
   same measurement (identical 0.8/0.95 scores), and the second instance filed
   #10187 for a defect #10173 had fixed 16 minutes earlier. The cause is in the
   trigger configuration at <https://claude.ai/code/routines>, which
   `docs/scheduled-tasks.md` reserves for the Owner. **Ask: inspect that
   trigger for a duplicate or drifted schedule and delete the extra.**
2. **`main`'s `strict` flag cannot be measured by any automation — re-measure it
   once with an admin token and record the value.** Both the Monday Actions row
   and this session get `403 Resource not accessible by integration` on
   `repos/…/branches/main/protection/required_status_checks`
   (`GITHUB_TOKEN` lacks `Administration:read`). `main-strictness.mjs` fails
   closed to `strict: true` per ADR-027, which is indistinguishable from a real
   `true`, so two consecutive retros have been unable to say whether
   `update-branch` churn is a genuine N-squared tax. **This is the fourth retro
   to ask** — the same escalation appears in the 2026-10-25, 2026-11-09 and
   2026-11-16 entries, so either the ask is wrong or escalations are not being
   read; worth knowing which. It costs about 30 seconds. **Ask: run
   `gh api repos/mattbutlerengineering/mattbutlerengineering/branches/main/protection/required_status_checks`
   with an admin token and put the result in `gotchas.md` with its date.**
3. **Triage [#10637](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/10637)
   — production chat is returning `gen-error` to guests** on availability,
   reservations and guest-search, found by the daily probe on 11-29. This is the
   only guest-facing item in the backlog and the only one where delay has a
   venue cost. **Ask: decide rollback vs forward fix.**

---

## 2026-11-23

Window: **2026-11-16 → 2026-11-22** (artifacts through `2026-11-23T00:04Z`).
Sources, all queried live this run: `node scripts/collect-sdlc-speed.mjs --days 7
--regressions`, `node scripts/routine-liveness.mjs --dry-run`, `node
scripts/main-strictness.mjs`, GitHub REST via `gh api` (`search/issues`,
`pulls`, `issues`, `commits`, `actions/workflows/*/runs`, `actions/runs/*/jobs`,
`actions/jobs/*/logs`), heartbeat issue #6211 (114 comments in-window),
`metrics/stale-human-blocked.jsonl`, `metrics/process-metrics.jsonl`,
`.claude/improvement-loop/log.md`, `.claude/rules/gotchas*.md`, and the working
tree at `dc6d801`.

**The week's one story is 2026-11-20, when `main` went red from two unrelated
causes at the same time and the overlap cost a spurious revert.** A knip
entry-root test broke on main at 16:47Z, and independently the `Report CI
Health` job had been failing since 05:53Z on a Cloudflare KV free-tier write
quota. With two causes live, the next merge took the blame: #9218
(`revert: #9210 (fixes broken main)`) was opened at 17:05Z against an innocent
PR and closed unmerged 15 minutes later. Both causes are now fixed. Flow was
otherwise strong — throughput flat (123 issues filed / 122 closed), every
routine alive, and every SDLC-speed class faster than the prior recorded week
with zero regression proposals.

### Routine liveness

All 14 catalog routines produced their expected artifact in the window.
Verified by signature, not assumption. Heartbeat routines were checked day by
day on #6211; PR-signature routines by title match.

| Routine                          | Evidence                                                                                                                                                          | Verdict                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `mbe-morning`                    | heartbeat all 7 days (11-16…11-22)                                                                                                                                | alive                        |
| `mbe-evening`                    | `chore(metrics): progress-tracker` 7/7 days (#8946…#9369)                                                                                                         | alive                        |
| `mbe-auditor`                    | heartbeat all 7 days                                                                                                                                              | alive                        |
| `mbe-daily-issue`                | heartbeat all 7 days — but 6 of 7 produced nothing (see Blockers)                                                                                                 | alive, not productive        |
| `mbe-learning-loop`              | `chore(metrics): learning-loop` 7/7 days (#8981…#9422)                                                                                                            | alive                        |
| `mbe-ui-quality`                 | `chore(ui-quality): ledger` 7/7 days (#8960…#9385)                                                                                                                | alive                        |
| `mbe-feature-drain`              | 73 heartbeats, 10+ signature PRs (#9205…#9420)                                                                                                                    | alive                        |
| `mbe-weekly-improve`             | #9200 `fix(acmm): weekly improve 2026-11-20 — resolve active-criterion workflows by file name` **and** `.claude/improvement-loop/log.md` §2026-11-20 naming #9200 | alive, signature + log match |
| `mbe-doc-rot`                    | #9211 `docs: weekly rot sweep 2026-11-20`                                                                                                                         | alive                        |
| `mbe-weekly-retro`               | #8938 (last week's entry)                                                                                                                                         | alive                        |
| `mbe-monthly-meta-audit`         | not due (1st of month)                                                                                                                                            | n/a                          |
| `drift-fix`                      | 7/7 scheduled runs `success`, no PR                                                                                                                               | alive (no PR = no drift)     |
| `metrics-collectors`             | 7/7 scheduled runs `success`                                                                                                                                      | alive                        |
| `audit-sweep` (`mbe-deep-audit`) | weekly run 2026-11-17 `success`                                                                                                                                   | alive                        |

Two liveness notes that are **not** deaths:

- **`scripts/routine-liveness.mjs --dry-run` flagged 5 routines `dark` this run
  (`mbe-auditor`, `mbe-daily-issue`, `mbe-morning`, `mbe-ui-quality`,
  `mbe-feature-drain`) — all five are false.** The script classifies against
  each routine's _own_ period, and this retro ran at `00:04Z`, four minutes
  into a new UTC day, so the current daily period was empty by construction.
  Every one of the five has a heartbeat or signature PR on each of the 7 days.
  Reading that table without the clock is how a healthy fleet gets filed dark.
- **`mbe-prune` kept posting heartbeats for two days after its 2026-11-18
  retirement** (#9070): heartbeats on 11-19 and 11-20, then silence. Retirement
  requires a manual trigger-disable at claude.ai after the docs PR merges, and
  the gap is exactly that manual step's latency. It stopped; nothing to fix.

`metrics/stale-human-blocked.jsonl` has no 2026-11-22 batch, and that is also
correct, not a miss: the 11-22 run logged `considered 20 open candidate(s),
found 0 stale issue(s), labeled 0, recorded 0 row(s)`. Why it found zero is a
real bug — see Blockers.

### Blockers (human-blocked backlog)

Membership from the label query (`ready-for-human`, `needs-review`, `blocked`,
`agent-failed`, `stealable`): **11 open issues**. `blocked`, `agent-failed` and
`stealable` are all empty. Ages come from the latest `detected_at` batch in
`metrics/stale-human-blocked.jsonl` (`2026-11-15T20:26:41.219Z`), which holds
exactly one row; every other issue is marked **unknown** rather than back-filled
from `updatedAt`.

| Issue | Labels                        | Age                              | What a human must do                                                                                              |
| ----- | ----------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| #7715 | `ready-for-human`             | **15 days** (as of 11-15 detect) | Decide whether to park the OTel 3.0 tracker until upstream ships, or keep paying for a weekly re-measure comment. |
| #4670 | `ready-for-human`             | unknown                          | Confirm the 4 orphaned cloud resources are safe to delete, then say so on the issue.                              |
| #9234 | `ready-for-human`             | unknown                          | Confirm #9228 (Workers Rate Limiting binding) fully superseded this, and close it.                                |
| #9421 | `ready-for-human`             | unknown                          | Nothing — self-resolving (see Recurring causes); close it.                                                        |
| #9308 | `needs-review`                | unknown                          | Nothing — fix already merged as #9324, waiting only on the metric window.                                         |
| #9317 | `needs-review`, `needs-human` | unknown                          | Approve or reject moving client-mirrored availability rules into `@mbe/availability`.                             |
| #9381 | `needs-review`                | unknown                          | Product decision: is chat-first hospitality onboarding wanted at `size:l`?                                        |
| #9238 | `needs-review`                | unknown                          | Product decision on which metrics are allowed to read as empty vs. stale.                                         |
| #9346 | `needs-review`                | unknown                          | Nothing — the routine reports it resolved pending the next scheduled run.                                         |
| #9356 | `needs-review`                | unknown                          | Confirm the marketing e2eStability cause string is now correct, and close.                                        |
| #9395 | `needs-review`                | unknown                          | Decide whether Shipped Features Snapshot should be watched or exempted.                                           |

**Why #7715 is the only row, and why the 11-22 detector saw nothing.**
`lastHumanTouchAt()` filters bot actors with `isBotActor()`, which matches only
logins ending in `[bot]`. The cloud routines and `reviewed-merge.yml` author as
`mattbutlerengineering` — a `User`, via `AUTOMATION_PAT` — so **every routine
comment counts as a human touch.** #7715 is the proof case: its last genuine
human decision is `2026-10-31T13:45:10Z`, but routine comments on 11-16, 11-16
and 11-20 ("Re-measured 2026-11-15 (`npm view`)", "Status check 2026-11-19
(read-only)") reset `last_human_touch_at` to 11-20, three days before this
retro, well inside the 14-day threshold. The detector that exists to surface
ignored issues is being blinded by the automation watching them. This is the
#5638 pattern — _a gate that grades the automation must not read a signal the
automation itself emits_ — recurring in a new place.

**Six of seven `mbe-daily-issue` fires produced nothing, and the cause is label
pollution, not an empty queue.** Its 11-22 heartbeat enumerates the whole
triage: of 17 `ready` issues reviewed oldest-first, **all 17 were skipped** —
`#4670`/`#7715`/`#9234` need an Owner decision, `#9238` is a product decision,
`#9308` is already fixed pending metric recovery, `#9312`/`#9356` are claimed by
other workers, `#9314`–`#9316` block on a design conversation, `#9331`–`#9334`
are proposals inside the veto window, `#9335` is a tracking issue, `#9346` is
already resolved. The `ready` label — the contract that means
_agent-pickable-now_ — currently also carries human-blocked, in-veto, claimed,
tracking and already-resolved work. Three issues (#4670, #7715, #9234) carry
`ready` **and** `ready-for-human` simultaneously, which are mutually exclusive
by design. The cost is a full cloud session per day re-deriving the same
triage and opening nothing.

### Friction (PR flow)

From `collect-sdlc-speed.mjs --days 7 --regressions`, run live this session.
Open-to-merge minutes, **by author class** (263 PRs merged in-window):

| Class          | n   | p50  | p90   | max    | 3 slowest           |
| -------------- | --- | ---- | ----- | ------ | ------------------- |
| human          | 164 | 34.1 | 350.8 | 1196.3 | #9275, #9054, #9052 |
| agent          | 80  | 20.3 | 194.4 | 640.0  | #8956, #9228, #8958 |
| dependabot     | 5   | 40.4 | 46.2  | 46.2   | #8971, #8970, #8982 |
| github-actions | 14  | 77.1 | 256.3 | 267.3  | #9037, #9024, #9091 |

`ci.yml` pull_request wall-clock: **p50 6.6 min, p90 31.7 min** over 431 runs.
Slowest job by median: **`Test (Node 22, rest)` at 3.4 min**. Lockfile-touching
share of sampled runs: **0%** — no cold-turbo tax this week.

**Every class improved against the previous recorded `sdlcSpeed` row
(2026-11-06):** human p90 446.5 → 350.8, agent p90 853.2 → 188.9, dependabot
p90 1917.5 → 46.2, `ci.yml` p50 10.7 → 6.6. `proposals` is empty; no regression
issue was filed, correctly.

**`mainStrict` is `null` with `mainStrictSource: "unavailable"` — unmeasured,
and it has never once been measured.** All three recorded `sdlcSpeed` rows
(11-05, 11-06, 11-21) carry the same `unavailable`. `gh api
repos/.../branches/main/protection/required_status_checks` answers `403
Resource not accessible by integration` from this session too.
`scripts/main-strictness.mjs` returned `{"strictMain":true}`, but that is its
**fail-closed default on error** (ADR-027), not a reading — it is not evidence
and is not reported as one here. Consequence: whether `gh pr update-branch`
churn is a real N-squared cost (ADR-016/ADR-023) is still unknown. No value is
filled in. See Escalations.

Hand-measured, since the sensor does not cover it:

- **~34 of 350 PRs created and merged in-window (~10%) went red at least once
  before merging** — 35 distinct non-`main` branches appear in the 76 failed
  `ci.yml` runs, less the `changeset-release/main` pseudo-failures below.
- **One revert opened, zero merged.** #9218 (`revert: #9210`) was opened 17:05Z
  on 11-20 and closed unmerged at 17:21Z once the real cause was identified.
  Forward-fix PRs #9217 and #9219 landed instead. No merged revert in the window.
- **Slowest PR: #9275** (`fix(rialto-web): make the privacy page describe what
the site actually does`), 1196 min / ~20 h open. Opened 11-20T22:15Z, merged
  11-21T18:12Z — it spanned an overnight gap with no human awake to review, not
  a CI or gate problem. The slow tail in the human class is review latency
  across sleep, which is the expected shape for a single-maintainer repo.

### Recurring causes

76 `ci.yml` runs failed in the window out of 431 (~17.6%). Grouped by cause,
failing-job tally across all 76: `CI Gate` 44 (aggregator), `Test (Node 22,
rest)` 20, `Build` 20, `Report CI Health` 17, `Prepare` 2, `Lint` 2,
`Docs Formatting` 2, `AI Antipattern Ratchet` 2.

**1. Cloudflare KV free-tier write quota turned `main` red 17 times in 13 hours
— and none of it was a code defect.** All 17 `Report CI Health` failures are on
2026-11-20, from 05:53Z to 18:49Z, and none before or after. The job log is
unambiguous: `error 10048: your account has reached the free usage limit for
this operation for today`, from a `PUT` to the health KV namespace, followed by
`exit 1`. Because the job runs `if: always() && github.ref ==
'refs/heads/main'`, a _reporting_ step's external quota failure made the whole
run conclude `failure`. #9212 (merged 16:47Z) added the diagnostics that made it
legible — before it, `curl -f` hid both status and body behind exit 22 — and
#9221 (merged 19:05Z) fixed it by skipping the write when the stored conclusion
is unchanged and under 24 h old, and tolerating 429. Last failure 18:49Z, 16
minutes before the fix. Confirmed clean on 11-21 and 11-22. **Bitten 17 times,
not in `gotchas.md`.** Proposed entry, for human review:

> **A reporting job must not fail the run it reports on.** `Report CI Health`
> wrote to Cloudflare KV with `if: always()` on main and `exit 1` on any
> non-2xx; the free tier caps daily KV **writes** (`error 10048`, HTTP 429), so
> one quota exhaustion turned 17 green main runs red in 13 h and fed the
> `ciHealth` pass-rate sensor its own outage (#9212, #9221). Dedupe the write
> (GET first, skip when conclusion is unchanged and < 24 h old) and never let a
> telemetry step set the run's conclusion.

**2. A red `main` still does not prove the newest merge caused it — and this
week it cost a revert PR.** At 16:47Z on 11-20 #9211 (`docs: weekly rot sweep`)
merged and broke `scripts/__tests__/knip-entry-roots.test.mjs`, because
`dep-graph-discovery.mjs` was no longer listed in `knip.jsonc`. One minute
later #9210 merged into that red main. #9218 was opened at 17:05Z to revert
#9210 — the innocent PR — and burned a full CI run, a tier classification, an
automated review and a preview deploy before being closed at 17:21Z with the
correct attribution (the Owner's own comment on #9218 names the knip test and
#9211). Fixed forward by #9217 and #9219. The gotcha already exists
(_"A red main run does not prove the newest merge caused it — match each failing
job to the diff before reverting"_, `RCA-PR-8701.md`); what is new is that
**two independent red causes were live at once**, which is what defeated
attribution. Proposed extension to that entry:

> Corollary: when two causes are live at once, per-job attribution is the only
> thing that works — 2026-11-20 had a knip entry-root break (#9211) and a
> Cloudflare KV quota failure (#9221) red simultaneously, and the revert
> (#9218) went to the wrong PR.

**3. Sensor-regression issues outlive their own cause and park in the human
queue.** #9421 (`fix(ciHealth): pass_rate_pct regressed (-9)`, filed 11-22
19:11Z, `ready-for-human`) names visual red on main HEAD `e27a9a0`. Those same
workflows are `success` on 11-22 at 23:43Z (`apps-visual.yml` on `de49190f`,
`rialto-web-e2e.yml` on `00826c45`) after #9412 regenerated the two stale
baselines. Its own acceptance criteria are "pass_rate_pct returns to previous
level" and "verified by next learning loop run" — it self-resolves. #9308 is
the same shape: its fix merged as #9324 and it waits only on a metric window.
`.claude/improvement-loop/log.md` records this exact pattern on 2026-11-11
("a backward-looking artifact of an already-fixed incident still inside the
rolling window"). **Third occurrence, not in `gotchas.md`.** Proposed entry:

> **A rolling-window sensor re-reports an incident that is already fixed.**
> `ciHealth`/`queueEfficiency` regressions filed from a 30-run window keep
> firing until the bad runs age out, so the issue outlives its cause and parks
> in the human queue (#9308, #9421; same call made on 2026-11-11). Before
> filing, check whether every run in the regression window is already
> attributed to a closed issue or merged fix.

**Not defects, excluded from the above:** 16 of the 76 failures are `ci.yml`
runs on `changeset-release/main` that executed **zero jobs** (14 of 16 report
`total_count=0`), paired with `action_required` siblings — the changesets
bot's `GITHUB_TOKEN` pushes land runs that wait for approval and conclude
`failure` without running code. They are not defects but they do inflate the
denominator the `ciHealth` pass-rate sensor reads. Separately, 2 failures are
`chaos/synthetic-bug-*` branches — the `chaos-agent`'s seeded bugs being caught
exactly as designed, a healthy signal.

### Throughput

| Measure               | Value                  |
| --------------------- | ---------------------- |
| Issues filed (7 d)    | 123                    |
| Issues closed (7 d)   | 122                    |
| Net                   | **+1 (flat)**          |
| Open issues (all)     | 21                     |
| Open `ready`          | 12                     |
| PRs created in-window | 364 (350 since merged) |
| PRs merged in-window  | 263                    |

Backlog is **flat, not shrinking or growing** — 123 in, 122 out. That is a
steady state, and at 21 open issues total the absolute depth is low. Last
week's retro flagged open `ready` = 0 as its own problem; it is now 12, but
Blockers shows that number is not what it looks like: a `mbe-daily-issue` fire
found 17 `ready` issues and could act on none of them. **The honest read is
that `ready` depth is currently unmeasurable as a queue signal**, and fixing
the label contract has to come before trusting it.

`metrics/queue-telemetry.jsonl`'s recent rows carry `cost_usd: null` and no
`composite`/`ready` fields at the top level, so no cost or depth trend is drawn
from it here. `metrics/process-metrics.jsonl` holds only three `sdlcSpeed` rows
(11-05, 11-06, 11-21), which supports the week-over-week comparison in Friction
but not a trend line. Two points is not a trend and none is claimed.

### Top 3 changes

1. **Make `ready` and `ready-for-human` mutually exclusive, mechanically.**
   Highest leverage this week by a wide margin: it is a label-automation change
   that recovers one full cloud session per day. `mbe-daily-issue` skipped 17 of
   17 `ready` issues on 11-22 and produced nothing on 6 of 7 days; three issues
   (#4670, #7715, #9234) hold both labels at once. Strip `ready` whenever
   `ready-for-human` is applied, and reject the pair in the label guard. Filed
   as #9426 (`ready`).
2. **Stop counting the automation's own comments as human touches.**
   `isBotActor()` matches only `[bot]` logins, so routine comments authored as
   `mattbutlerengineering` via `AUTOMATION_PAT` reset `last_human_touch_at`.
   The 11-22 detector found 0 stale of 20 candidates while #7715 had gone 22
   days without a human decision. This disables the one detector that exists to
   surface ignored work. Filed as #9428 (`ready`).
3. **Let the learning loop close its own regression issues when the metric
   recovers.** #9308 and #9421 both sit in the human-blocked queue with fixes
   already merged, waiting only on a rolling window; the same call was made by
   hand on 2026-11-11. Their acceptance criteria already say "verified by next
   learning loop run" — honour that automatically instead of routing it to a
   human. Filed as #9429 (`ready`).

### Escalations

Only a human can do these. None is filed as `ready`.

- **`mainStrict` has never been measured — grant `Administration: read` or
  record it by hand.** The Monday `metrics-collectors.yml` row and this session
  both get `403` on `branches/main/protection/required_status_checks`, and
  `main-strictness.mjs` fails closed to `true`, which is not a measurement.
  Ask: add a PAT with `Administration: read` as a repo secret for
  `metrics-collectors.yml`, or run `node scripts/main-strictness.mjs` once from
  an admin-authenticated local shell and paste the result into the issue. Until
  then no retro can say whether `update-branch` churn is a real cost.
- **Decide the Cloudflare KV health-write budget.** #9221 dedupes the write to
  at most one per day, which fits the free tier but caps `ci/latest` freshness
  at 24 h. Ask: accept once-daily health freshness, or upgrade the Cloudflare
  plan so the health KV can be written per-run.
- **#4670 — confirm the 4 orphaned cloud resources are safe to delete.** The
  audit cannot tell intentional from abandoned; an agent must not delete cloud
  resources on inference.
- **#7715 — decide whether the OTel 3.0 tracker stays on a weekly re-measure.**
  Blocked upstream on one package with no local work possible. Each weekly
  comment also resets the staleness clock (see Blockers), so the cheapest fix
  may be to park it with `deferred` until upstream ships.
- **#9317 and #9314–#9316 — approve or reject the availability architecture
  direction.** Four `ready` issues, three of them `size:l`, all blocked on one
  design conversation. `mbe-daily-issue` has skipped them on every fire. One
  decision unblocks four issues; this is the largest single parked batch.
- **#9381 — product decision on chat-first hospitality onboarding** (`size:l`).
- **Three proposed `gotchas.md` entries** are drafted verbatim in Recurring
  causes (reporting-job conclusion, two-simultaneous-red-causes corollary,
  rolling-window re-reporting). They are proposals for human review, not
  written silently. The transcript harvest that would normally mine these
  (`/idea-to-prod:knowledge-base`) is local-only and does not load in a cloud
  session.
- **One methodology note, no action needed.** This checkout is shallow
  (`git rev-parse --is-shallow-repository` → `true`, depth 50), which makes
  `git log -S` and `git log --since` attribute file history to the graft
  boundary commit. It briefly mis-attributed the #9221 KV fix to an unrelated
  rialto PR in this run; the real commits were recovered via `gh api
repos/.../commits?path=`. Worth knowing before trusting local history in a
  cloud routine.

---

Older entries (`2026-11-16` through `2026-08-02`) are archived in
[`docs/process-retro-archive.md`](./process-retro-archive.md).

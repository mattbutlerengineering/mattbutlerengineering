---
stage: architect
run: feature:testing-model
date: 2026-12-29
ux: none
---

# Testing model for AI-written code: technical design

Tracking issue: #15037. Children: #15038 to #15043.

## Problem

Tests are growing faster than the code. From 2026-10-01 to 2026-12-29 the repo gained about 440k net test lines against about 284k net source lines, in 3,328 test files.

| Measurement (`origin/main`, 2026-12-29)                      | Value                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------- |
| Slowest suites on a cache miss in CI                         | reservations 243-309 s, `@mbe/scripts` 175-196 s        |
| Package-level skipping                                       | Works. A reservations-only PR reran 3 of 49 turbo tasks |
| One changed file                                             | Reruns every test in its package                        |
| `@mbe/scripts` inputs                                        | Include all app and package source                      |
| `mbe-bug-hunt` fixes, its first three days (from 2026-12-27) | 71                                                      |
| Earlier prune attempts (#9336, `mbe-test-prune`)             | Removed nothing                                         |

## Approach

AI made tests cheap to write and made bug hunting better. It did not make tests cheap to run, and it did not make their expected values right. So an agent may write any number of tests while working, but commits only those that state something the code must always do. CI then runs only the tests a change can affect, with a full run behind it.

### The layers

| Layer                       | Holds                                                               | Committed                           | Blocks a merge |
| --------------------------- | ------------------------------------------------------------------- | ----------------------------------- | -------------- |
| 1. Make it impossible       | Types, schemas, lint, database constraints                          | Yes                                 | Yes            |
| 2. Contracts and invariants | Money, auth, tenant isolation, state machines, API shapes           | Yes, always                         | Yes            |
| 3. Behavior at a boundary   | Routes, rendered components, exported functions (the default layer) | If it earns it                      | Yes            |
| 4. A few whole journeys     | Book, pay, cancel, seat                                             | Yes, few                            | Yes            |
| 5. AI hunting               | Throwaway tests per diff, `mbe-bug-hunt`                            | No. A confirmed bug leaves one test | No             |
| 6. Production               | Probes, post-deploy checks, rollback                                | Not applicable                      | Rolls back     |

A test is committed only with one of four reasons: **contract** (a guest, venue, operator or program relies on it), **invariant** (money, auth, tenant isolation, migration, accessibility), **regression** (it failed before the fix) or **journey**. Expected values come from the requirement, never from the code's output.

## Components

### 1. The rule and its enforcement (#15038)

- ADR-085 will record the decision. `.claude/rules/test-decisions.md` will hold the working rule, scoped to test files so it costs nothing in other sessions.
- `.claude/agents/reviewer.md` judges the two things a script cannot: a committed test with no reason, and an expected value that does not trace to the issue.
- `scripts/check-test-hygiene.mjs` gains a `prose-only` rule. A test file is prose-only when it reads a `.md` path, imports no repo module outside `__tests__` and starts no process. Vitest and Node built-ins do not count as repo modules. Current hits go into `scripts/test-hygiene-allowlist.json`, which only shrinks. A new hit fails CI.

### 2. Pruning dead subjects (#15039)

A test may be deleted when its subject is gone, one-off or unused, when it only pins prose, or when it duplicates a named test. Coverage may nominate a test. It never justifies a deletion. Auth, payment, tenant isolation, migration and accessibility tests are never deleted by this process.

### 3. Splitting the scripts suite (#15040)

```text
test:coverage (repo group)        inputs: today's wide list in scripts/turbo.json
  dependsOn test:coverage:unit    inputs: scripts/**, its real dependencies, vitest config
```

- `scripts/vitest.config.mjs` classifies each file. Unknown files go to `repo`, so a wrong guess costs time and never skips a test.
- The CI command stays `turbo run test:coverage`. The `repo` script merges both coverage reports with `scripts/merge-istanbul-coverage.mjs` into the one path `CI Gate` reads.
- Proof: run the `unit` group in a copy that contains only the declared `unit` inputs. A failure moves that file to `repo`.
- Each run writes its coverage to its own directory, so neither overwrites the other.

### 4. Related-test selection (#15041)

`scripts/select-related-tests.mjs` takes a base ref and returns one entry per package.

```ts
type Selection =
  | { package: string; mode: "full"; reason: string }
  | { package: string; mode: "files"; files: string[]; alwaysRun: string[] };
```

It returns `full` when the diff touches the lockfile, a `package.json`, `turbo.json`, `patches/`, Vitest, TypeScript or setup config, a Prisma schema, or a workspace package this one depends on. It also returns `full` on any error.

Otherwise `files` comes from Vitest's `--changed` import graph. `alwaysRun` holds every test that reads files, starts a process or uses a computed import, because [the graph does not follow those](https://vitest.dev/guide/cli).

`precheck.mjs --targeted-tests` uses the selection locally as soon as it exists.

**Shadow record.** CI still runs everything. A non-blocking step writes one JSON artifact per run: selection per package, failed test files, failures outside the selection (misses) and the seconds the unselected files took. `scripts/related-tests-report.mjs` totals them.

### 5. Throwaway tests per diff (#15042)

A `diff-catcher` agent reads the issue's intent and the diff. In a scratch copy it writes a few tests, then runs each against the parent and the change. It reports only a test that passes on the parent and fails on the change, with the command to reproduce it. It commits nothing and blocks nothing.

The pilot covers 20 product PRs. It stays only if it finds at least 2 confirmed bugs and at least 1 in 3 reports is real.

### 6. Switching PRs to selected tests (#15043)

- Condition: 14 days and at least 20 PR runs with real test failures, with zero misses.
- PRs run a separate `test:related` task, so a partial result is never cached as a full pass.
- Pushes to `main` run everything and enforce the coverage floors.
- A repository variable returns PRs to full runs without a code change.
- `CI Gate`'s coverage merge accepts a partial PR run. Coverage floors then block on `main`, not on PRs.
- A new scheduled run executes every test with the turbo cache ignored. No such run exists today.

## Decisions

- **Commit by reason, not by volume.** Rejected: a test-count or line budget, which says nothing about which tests matter.
- **Delete only dead subjects.** Rejected: coverage-based reduction. Reduced suites missed faults in up to 52.2% of 1,478 real failed builds ([Shi et al., ISSTA 2018](https://mir.cs.illinois.edu/gyori/pubs/issta18.pdf)).
- **Shadow before gating.** Rejected: selecting on PRs at once, which would find missed links by breaking `main`.
- **Vitest's graph plus an always-run list.** Rejected: a per-test coverage map, which has to be recorded, stored and kept fresh.
- **AI-written tests and bug hunts advise.** Rejected: letting them block a merge. The existing `reviewer` verdict still gates unattended merges. Generated tests can assert faulty behavior: 8-17% did in one preprint that used planted faults and one small model ([arXiv 2610.11835](https://arxiv.org/abs/2610.11835)).
- **Keep test-first.** Rejected: dropping TDD. The change is in what gets committed.

## Risks

| Risk                                          | Guard                                                   |
| --------------------------------------------- | ------------------------------------------------------- |
| Selection misses a real failure               | Shadow period, full run on `main`, switch-back variable |
| A wrong turbo input gives a stale cached pass | A scheduled uncached run, built in #15043               |
| Agents commit no tests for real behavior      | Coverage floors only rise (ADR-061), reviewer checks    |
| Pruning removes a useful guard                | Named classes only, each removal listed with its reason |
| Bugs after merge rise                         | Measured monthly on #15037. Pruning stops if they rise  |

The bug-hunt count shows that bugs got past the tests. It does not show that fewer tests would be safe.

About 65% of wall time in the slowest CI runs is waiting for a runner (#13975). This design cuts runner minutes, which helps that only indirectly.

## Acceptance criteria

- A contributor can tell whether to commit a test from the four reasons.
- A new test that only checks prose fails CI.
- A change to one app leaves the `scripts` unit group cached.
- A report shows what selection would have skipped and missed before any PR depends on it.
- The pilot ends with a keep or remove decision from recorded numbers.

## Order of work

#15038, #15039, #15040, #15041, #15042, then #15043 once its condition is met.

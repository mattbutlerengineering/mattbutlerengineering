---
id: ADR-085
title: Commit a Test Only for a Reason
status: active
date: 2026-12-29
---

# ADR-085: Commit a Test Only for a Reason

Tracker #15037. Implemented by #15038.

## Context

The testing pyramid is a cost model: unit tests are cheap, end-to-end tests are slow and brittle. AI agents removed the cost of writing a test. They did not remove the cost of running and maintaining it, and they did not make its expected value right. From 2026-10-01 to 2026-12-29 this repo gained about 440k net test lines against about 284k net source lines.

One preprint, using planted faults and one small model, found 8-17% of generated tests asserted faulty behavior ([arXiv 2610.11835](https://arxiv.org/abs/2610.11835)). It happened here: before #14942, two assertions required a button to say "Copied!" when nothing was copied.

## Decision

- An agent may write any number of tests while working. Test-first stays mandatory.
- A test is committed only for a **contract**, an **invariant**, a **regression** or a **journey**.
- Expected values come from the requirement, never from the code's output.
- AI bug hunting is advisory. A confirmed bug leaves one regression test. The existing `reviewer` verdict still gates unattended merges.
- Tests are removed when their subject is dead, never on coverage overlap alone.

The working rule is `.claude/rules/test-decisions.md`.

## Enforcement

- `scripts/check-test-hygiene.mjs`, rule `prose-only`: a test that reads a `.md` file, imports no code and starts no process fails. Existing hits sit in the ratchet allowlist.
- The `reviewer` agent flags a committed test with no reason, and an expected value that does not trace to the issue.
- Coverage floors still only rise (ADR-061).

## Rejected options

- **A cap on test count or lines.** A count says nothing about which tests matter.
- **Coverage-based suite reduction.** Reduced suites missed faults in up to 52.2% of 1,478 real failed builds ([Shi et al.](https://mir.cs.illinois.edu/gyori/pubs/issta18.pdf)).
- **Dropping test-first.** The change is in what gets committed, not in how code gets written.
- **Letting AI-written throwaway tests or bug hunts block a merge.** Their false reports are too frequent for them to act as proof.

## Consequences

Some tests an agent wrote will not be merged. If bugs found after merge rise, this decision is revisited.

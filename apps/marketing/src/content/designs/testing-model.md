---
title: Testing when AI writes the code
summary: Which tests are worth keeping when writing one costs almost nothing, and how to run only the ones a change can affect.
source: docs/features/testing-model/architecture.md
source-sha256: d9fec58d1f80736894e3280b50c3f6525dddac4750118284280deed53cc092ff
---

## Problem

The classic advice is the testing pyramid: many small **unit tests** of single functions, fewer
tests of how parts work together, and very few tests that drive the whole product like a user. The
shape is about cost. Small tests are cheap and fast, and large ones are slow and break often.

AI coding tools change one of those costs. A test now takes almost no effort to write. In this
repo, between October and December 2026, test code grew by about 440,000 lines while the code it
tests grew by about 284,000.

Writing is the only part that got cheaper. Every test still takes time to run, and someone still
has to fix it when it breaks. A test can also be wrong: when one assistant writes both the code and
its test, both can share the same mistake. In one study using deliberately planted faults and one small
model, 8 to 17% of generated tests [expected the faulty behavior](https://arxiv.org/abs/2610.11835).

At the same time, AI got much better at hunting for bugs. An automated bug hunt here landed 71
fixes in its first three days, in code that already had many tests.

## Approach

Let the assistant write as many tests as it likes while it works. Keep only the ones that state
something the code must always do.

The pyramid becomes six layers:

- **Make the mistake impossible.** Type checking, data rules and database rules.
- **Contracts and invariants.** Money, sign-in, keeping one customer's data from another. Always
  tested, and a failure blocks the change.
- **Behavior at the edge.** What a screen or a service does, as seen from outside. This is the
  default kind of test.
- **A few whole journeys.** Booking, paying, cancelling, seating.
- **AI hunting.** Throwaway tests written for one change, then discarded. It gives advice and never
  blocks. A confirmed bug leaves one permanent test behind.
- **The live site.** Automatic checks after release, and automatic undo.

A test is kept for one of four reasons: someone relies on the behavior, it guards something that
must never break, it failed before a bug was fixed, or it covers a whole journey. The expected
answer must come from the requirement, never from whatever the code happens to do today.

Running is the other half. When a change is small, only the tests it can affect should run, with
every test still running once the change is merged. To find out whether that is safe, the new
selection first runs silently beside the old full run, and records anything it would have missed.

## Decisions

- **Keep tests for a reason, not up to a number.** A limit on how many tests may exist was
  rejected, because a count says nothing about which ones matter.
- **Delete only what has nothing left to protect.** Deleting a test because another one runs the
  same lines was rejected: a study of 1,478 real failures found that suites trimmed this way
  [missed faults in up to 52.2% of them](https://mir.cs.illinois.edu/gyori/pubs/issta18.pdf).
- **Prove selection before trusting it.** Skipping tests from day one was rejected, because the
  first missed link would break the main copy of the code.
- **AI-written tests and bug hunts advise.** Letting them block a change was rejected, because
  they are not reliable enough to act as proof. The existing automated code review can still hold
  a change back.
- **Still write the test first.** Dropping test-first work was rejected. What changes is what gets
  kept afterwards.

## Acceptance criteria

This is a plan. The work is tracked in #15037 and has not been built yet.

- Tell whether a new test should be kept by checking it against four reasons.
- See a change fail its checks when it adds a test that only checks the wording of a document.
- See a small change to one app skip the unrelated tooling tests.
- Read a report of what test selection would have skipped and missed, before any change depends on
  it.
- See the AI hunting trial end with a keep or remove decision based on recorded results.

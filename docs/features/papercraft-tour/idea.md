---
stage: idea
run: feature:papercraft-tour
date: 2026-12-09
tracker: #11577
assumptions:
  - "Slug papercraft-tour was proposed by the stage and not contested by the Owner."
  - "Work-in-flight check ran 2026-12-09 (git branch -a --no-merged origin/main, git worktree list, run-artifact diff of candidate branches): nothing matches. feat/live-demo-venue overlaps the audience, not the solution."
  - "The optional last30days corroboration was not offered or run; evidence is the Owner's judgment only."
---

# Idea: Papercraft tour of the operator loop

> "for the hospitality homepage, I want to create an animated papercraft demo about using hospitality. Setting up the venue, configuring availability, having customers sign up for reservations, vist the venue, pay, etc."

Correction, 2026-12-09 (UX Design): wherever this brief says the deposit is "applied", read "No fee charged". Hospitality holds the deposit on the card and charges it only for a late cancel or no-show; nothing credits it against a bill. See `ux.md`.

## Problem

"I looked at the homepage and I can't remember it. It's accurate, but it reads like every other reservations site."

The signed-out landing is the "One night of service" scroll (`apps/hospitality/src/components/showcase/`). It is honest, with every claim labelled shipped or concept, but nothing on it sticks. It also starts mid-day: venue setup, availability and payment never appear.

## Who has it

Venue operators (owners and managers) evaluating whether Hospitality can run their venue. Today they skim the hero and claim lists, then leave without a picture of the product they could retell.

## Why now

Two things have just landed. Rialto now has a paper visual language: `PaperTicket`, `PaperReceipt`, `PaperStamp`, `PaperEnvelope`, `PaperFold`, `PaperTear`, plus the hand-drawn resource stickers (ADR-045). The full loop is shipped too, from self-serve venue setup through availability, public booking and Stripe deposits. The demo can show real flows instead of concepts.

## Evidence

Anecdote, n = 1: the Owner's own judgment that the page is forgettable. No analytics, session recordings or user feedback exist. The hospitality app has no product analytics.

## Ambition rung

Chosen: Showstopper, in the user's words: "an animated papercraft demo about using hospitality. Setting up the venue, configuring availability, having customers sign up for reservations, vist the venue, pay, etc."
Not taken: Solid: paper scenes for each step, with no continuous object and no pop-up; Moonshot: the visitor types their venue name, the pop-up book builds it, and one click makes it a live sandbox venue (seeded to docs/backlog.md).
Demo: pass — a paper venue pops up from the page and one ticket visibly travels from booking to table tent to a receipt stamped "deposit applied".
Removes a step: pass — the visitor sees the whole loop with no login, demo account or claim list to read.
Only this product: pass — built from Rialto's own Paper kit and resource stickers, and it shows only flows the product ships, including its Stripe deposit.
Achievable: pass — riskiest piece is the continuous ticket morph; a two-day spike proves one fold sequence on a mid-range phone.

## The demo

Before: an operator scrolls a text-heavy "One night of service" page and leaves with nothing to retell. After: a paper venue unfolds from the page, its hours are pinned up, and one paper ticket is booked, stamped with a deposit, folds into a table tent and tears off as a receipt marked "deposit applied".

## Riskiest piece + spike

One paper ticket morphing continuously through booking, table tent and receipt, plus the pop-up venue, in CSS/SVG with no 3D library. It must stay smooth on a mid-range phone. Spike, about two days: build the single ticket fold sequence with existing Paper components. Measure frame rate on a throttled mobile profile and check the reduced-motion still frame.

## Cheapest kill test

Show a 15-second rough cut of the ticket journey to three people who have not seen the product. If none can retell the loop and none asks to see it again, kill or fall back to Solid.

## Solution hunch

A papercraft section opens the signed-out homepage and replaces `ShowcaseHero`. The "One night of service" scenes stay below it, unchanged. Steps: the venue pops up (setup), hours are pinned (availability), a guest books and the ticket gets a deposit stamp, the ticket becomes a table tent (visit), and the receipt tears off with the deposit applied (payment). Payment is shown only as the deposit, because Hospitality does not settle the final bill. A Replay control ends the sequence.

## Success in one sentence

A first-time visitor watches the opening demo once and can retell the loop (set up, open hours, booked, seated, deposit applied), and some visitors press Replay.

## Unknowns & risks

- Animation performance: the continuous morph and pop-up may stutter on mid-range phones without a 3D library (the spike's target).
- No analytics: the hospitality app has no product analytics, so counting Replay presses needs a new event sink.
- Layout shift: #9878 fixed a CLS of 0.57 on this landing (`landing-reserves-viewport.test.ts`), and a tall animated hero can bring it back.
- Dependency: part of the Paper kit is on the unmerged `feat/rialto-paper-family` branch.
- Reduced motion needs a still version that tells the same story.
- Audience: evidence is n = 1, and real operators may never visit this homepage.

---
stage: prd
run: feature:papercraft-tour
date: 2026-12-09
ux: required
---

# PRD: Papercraft tour of the operator loop

## Problem statement

An operator evaluating Hospitality lands on the signed-out homepage and finds it accurate but forgettable. The "One night of service" scroll starts mid-day. Venue setup, availability and payment never appear, so the operator leaves with no picture of the product they could retell. Evidence is anecdote, n = 1: the Owner's own judgment (`idea.md`).

## Solution

An animated papercraft demo opens the signed-out hospitality homepage and replaces `ShowcaseHero`. The "One night of service" scenes below it stay unchanged. The demo plays on its own when the page loads, in five stages, built from Rialto's Paper components:

1. Setup: a paper venue pops up from the page.
2. Hours: opening hours are pinned up.
3. Booking: a guest books, and the paper ticket is stamped with a deposit.
4. Visit: the ticket folds into a table tent.
5. Receipt: the ticket tears off as a receipt marked "deposit applied".

Payment appears only as the deposit, because Hospitality does not settle the final bill. A Replay control restarts the demo. With reduced motion on, the viewer gets still frames with a caption per stage instead.

## Actors

- **Evaluating operator** — a venue owner or manager on the signed-out homepage, deciding whether Hospitality can run their venue.
- **Owner** — Matt, who maintains the demo and reads the Replay signal.

## User stories

1. As an evaluating operator, I want the loop to play on its own when the page loads, so that I see how Hospitality works without clicking or signing in.
2. As an evaluating operator, I want to replay the demo from the start with one press, so that I can watch the moment I liked again.
3. As an evaluating operator who prefers reduced motion, I want still frames with a caption per stage, so that I get the same five-stage story without animation.
4. As the Owner, I want the demo to show only flows Hospitality ships, so that the homepage keeps its shipped-versus-concept honesty line.

## Success criteria

- [ ] The demo runs as written. Before: an operator scrolls a text-heavy "One night of service" page and leaves with nothing to retell. After: a paper venue unfolds from the page, its hours are pinned up, and one paper ticket is booked, stamped with a deposit, folds into a table tent and tears off as a receipt marked "deposit applied". The five stages play in order: setup, hours, booking with deposit, visit, receipt with deposit applied.
- [ ] The full loop finishes in 30 seconds or less from page load.
- [ ] Cumulative layout shift on the signed-out landing stays at or below 0.1, and `landing-reserves-viewport.test.ts` still passes (#9878).
- [ ] On a 4x CPU-throttled mobile profile in Playwright, the demo holds 60 fps within one measured tolerance, recorded in `verification.md`.
- [ ] With reduced motion on, nothing animates, and every one of the five stages shows a still frame with a caption.
- [ ] Captions and controls ship in every locale the landing already supports (en-US, es-MX, fr-CA).
- [ ] No stage shows a flow Hospitality does not ship; the receipt shows the deposit applied and no final-bill payment.
- [ ] Retell test: at least 3 of 5 first-time viewers can name at least four of the five stages after watching once.
- [ ] One Replay press restarts the demo from the venue pop-up.

## Out of scope

- The Moonshot: typing a venue name and getting a live sandbox venue (seeded to `docs/backlog.md`).
- Any change to the "One night of service" scenes below the demo.
- Showing final-bill payment, or any flow Hospitality does not ship.
- Pause-and-step controls.
- The event sink that counts Replay presses (see Open questions).
- Locales beyond the three the landing already supports.

## Open questions

- How are Replay presses counted? The hospitality app has no product analytics, so this needs a design call — Architect.
- Which Paper components does the demo need that exist only on the unmerged `feat/rialto-paper-family` branch, and should that branch land first? — Architect, with the Owner.
- Who are the five first-time viewers for the retell test, and when do they watch? — the Owner.

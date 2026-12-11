---
stage: decompose
run: feature:papercraft-tour
date: 2026-12-09
---

# Breakdown: Papercraft tour of the operator loop

Progress lives in the checkboxes below — Implement checks items off as their
acceptance criteria are met. All new files go in
`apps/hospitality/src/components/showcase/tour/`. The run ships as one PR
(tracker: #11577). Each item is built test-first.

## Milestone 1: the story without motion

- [ ] **Tour script and captions** — `tour-script.ts` with the five stages (id, caption key, duration) and the pure playback transitions, plus the `showcase.tour.*` keys in en-US, es-MX and fr-CA.
  - Accept: unit tests show `advance` on stage 5 sets `done`; `replay` returns stage 1, clears `userPaused` and `done`, and adds 1 to `run`; `togglePause` when `done` changes nothing; no transition mutates its input. The stage durations sum to 30 seconds or less. The en-US captions match the table in `ux.md`, and the catalog tests pass for all three locales.
  - Blocked by: —
- [ ] **Stage art and stills** — `TourStage.tsx` draws each of the five stages at rest with the Paper components, and `TourStills.tsx` shows all five with captions.
  - Accept: a render test finds five stills in order, each with its caption. Stage 1 shows the venue and the deposit being set, stage 3 the deposit stamp, and stage 5 a receipt stamped "No fee charged". No stage shows a bill payment or a credited deposit. The art is `aria-hidden`.
  - Blocked by: Tour script and captions
- [ ] **Opening section replaces the hero** — `TourHero.tsx` takes `onSignIn` and `signingIn`, renders headline, Sign In, the link to `#prep`, the ordered caption list and the stills; `ShowcaseHero.tsx` and `SilkFlow` are removed.
  - Accept: `ShowcaseLanding.test.tsx` passes with exactly one "Sign In" button, one `h1`, `#hero`, `data-scene="hero"` and `login-prompt`. The scenes below are unchanged. The section follows the light and dark sky as the hero did.
  - Blocked by: Stage art and stills

## Milestone 2: it plays

- [ ] **Playback hook** — `useTourPlayback.ts` runs the stage timer, pauses off screen and in a hidden tab, and pauses and resumes animations through `getAnimations`.
  - Accept: fake-timer tests show the five stages advance in order and rest on stage 5; resume continues with the remaining time; scrolling back does not undo a user's Pause; `replay` works while paused. It does not throw without `IntersectionObserver` or `getAnimations`.
  - Blocked by: Tour script and captions
- [ ] **Moving ticket and transitions** — the persistent ticket wrapper swaps faces from ticket to table tent to receipt, the venue pops up, hour slips pin and the stamp lands; `TourHero` plays the stage.
  - Accept: in a browser, the five stages play in order from page load with no click, and the ticket stays one element through stages 3 to 5 (a test checks the wrapper is not remounted between them). The stage box height is the same in every stage.
  - Blocked by: Playback hook, Opening section replaces the hero
- [ ] **Controls and fallback** — Pause/Play, Replay, the progress dots, the "3 of 5" caption, and the error boundaries.
  - Accept: one Pause press stops all motion and one Play press continues from the same point; Pause is hidden at rest on stage 5 with its space kept, and focus moves to Replay; one Replay press restarts at the venue pop-up; the dots are not buttons; a thrown stage view shows the stills, and "Sign In" still works.
  - Blocked by: Moving ticket and transitions

## Milestone 3: it meets the bar

- [ ] **Reduced motion, layout shift and contracts** — stills instead of animation under reduced motion, chosen at first render, plus the page-level checks.
  - Accept: with reduced motion on, the first render shows five stills with no buttons and no running animation, confirmed in a browser. Layout shift on the signed-out landing is 0.1 or less, measured in a browser and recorded for `verification.md`. `landing-reserves-viewport.test.ts`, `auth.spec.ts` and the landing static-graph check pass. Keyboard reaches Sign In, the night link, Pause and Replay in that order.
  - Blocked by: Controls and fallback
- [ ] **Frame-rate script** — an on-demand Playwright script that plays the tour under 4x CPU throttling on a mobile viewport and records frame intervals.
  - Accept: one command prints the median and worst frame interval; the result and the chosen tolerance around 60 fps are recorded for `verification.md`. It is not part of any CI gate.
  - Blocked by: Controls and fallback

## Design gaps found

None.

## Notes

- The retell test and the early 15-second kill test are Owner-only: #11600. Run the kill test once "Moving ticket and transitions" works.
- Replay counting is deferred: #11599.
- Implement must confirm `useMotionPreset().reduced` is true on the first render. If it is not, read the media query for the first render and log it here.
- New visible text on the signed-out landing can change visual baselines; regenerate them through the repo's usual route.

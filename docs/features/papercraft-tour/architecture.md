---
stage: architect
run: feature:papercraft-tour
date: 2026-12-09
---

# Architecture: Papercraft tour of the operator loop

## Approach

A client-only section in the hospitality app replaces `ShowcaseHero`. A pure playback model says which of the five stages is showing and whether the demo is running. A hook drives that model from timers, visibility and the two buttons. A stage view draws the current stage with Rialto's Paper components. One persistent wrapper moves across the stage while its face swaps from ticket to table tent to receipt, with a short fold or fade at each swap. Nothing crosses the network, and no library is added.

## Components

All new files live in `apps/hospitality/src/components/showcase/tour/`.

### Tour script (`tour-script.ts`)

- Responsibility: the ordered list of five stages, each with an id, a caption key and a duration, and the pure playback transitions. No React and no DOM.
- Collaborators: playback hook, stage view, stills view.

### Playback hook (`useTourPlayback.ts`)

- Responsibility: running the clock. It holds the stage timer, watches whether the stage box is on screen and whether the tab is visible, and pauses or resumes the running animations.
- Collaborators: tour script, tour section.

### Tour section (`TourHero.tsx`)

- Responsibility: the opening section. It keeps the headline, the one "Sign In" button, the `#hero` anchor, `data-scene="hero"` and the link to `#prep`, shows the controls and the ordered caption list, and picks the animated stage or the stills.
- Collaborators: playback hook, stage view, stills view, `ShowcaseLanding`.

### Stage view (`TourStage.tsx`)

- Responsibility: the art for one stage inside a fixed-height box, including the persistent ticket wrapper. The art is `aria-hidden`.
- Collaborators: `PaperFold`, `PaperTicket`, `PaperStamp`, `PaperTear`, `PaperReceipt`.

### Stills view (`TourStills.tsx`)

- Responsibility: five still frames with captions, for reduced motion and as the fallback when the stage cannot render.
- Collaborators: tour script, stage view.

`ShowcaseHero.tsx` and the `SilkFlow` background are deleted with this change. The scenes below are not touched.

## Data model

No persisted data. The playback state is in memory:

```ts
type StageIndex = 0 | 1 | 2 | 3 | 4;

interface Playback {
  readonly stage: StageIndex;
  readonly run: number; // bumps on Replay, remounts the stage
  readonly userPaused: boolean;
  readonly done: boolean; // resting on stage 5
}
```

`running` is derived, never stored: not `userPaused`, not `done`, the stage box on screen and the tab visible. So scrolling back never overrides a user's Pause. State is replaced, not mutated.

## Interfaces & contracts

### Playback transitions (`tour-script.ts`)

- Input: a `Playback` and one event: `advance`, `togglePause` or `replay`.
- Output: a new `Playback`. `advance` on stage 5 sets `done`. `replay` returns stage 1, clears `userPaused` and `done`, and adds 1 to `run`.
- Failure modes: none. Every event is valid in every state. `togglePause` when `done` changes nothing.

### Playback hook (`useTourPlayback`)

- Input: a ref to the stage box.
- Output: `{ stage, run, paused, done, togglePause, replay }`.
- Behaviour: the timer keeps the remaining time of the current stage, so resume continues from the same point. When not running, it pauses every animation and transition from `element.getAnimations({ subtree: true })`, and plays them on resume.
- Failure modes: without `IntersectionObserver` the box counts as on screen, as `useActiveScene` does. Without `getAnimations` the stage timer still pauses, but a transition in flight finishes.

### Tour section

- Input: `onSignIn`, `signingIn` (the same props `ShowcaseHero` takes today).
- Output: the section.
- Failure modes: an error boundary around the stage view shows the stills view. A boundary around the stills falls back to the ordered caption list. The headline and "Sign In" sit outside both, so they always render.

### Copy

- Input: keys under `showcase.tour.*` (five captions, Pause, Play, Replay, the "3 of 5" label) in en-US, es-MX and fr-CA.
- Output: rendered strings.
- Failure modes: a missing key fails the existing catalog tests.

## Stack & dependencies

- React state and timers — the sequence is five steps in a line.
- CSS transitions and keyframes, as the Paper components already use, paused with the Web Animations API.
- `useMotionPreset().reduced` from Rialto picks stills or animation (ADR-025). Implement must confirm it is already true on the first render.
- Paper components from `@mattbutlerengineering/rialto`, all on `main`. No dependency on `feat/rialto-paper-family`.

## Verification notes

- The playback transitions are tested as pure functions; the hook with fake timers.
- Existing contract tests must stay green: `ShowcaseLanding.test.tsx`, `auth.spec.ts`, `landing-reserves-viewport.test.ts`.
- The 60 fps criterion is measured by a Playwright script with 4x CPU throttling that records frame intervals. It runs on demand and its result goes in `verification.md`. It is not a CI gate.
- The 30-second criterion is a test on the sum of the stage durations.

## Decisions & alternatives

- **Persistent wrapper with swapped faces** over a true SVG morph — the morph needs new art, skips the Paper kit and is the largest frame-rate risk. Owner chose.
- **React state and timers** over an animation library — a new dependency for a five-step line.
- **Pause through `getAnimations()`** over `animation-play-state` — CSS cannot pause a transition, and most Paper motion is transitions.
- **Remount on Replay** over resetting each component — Paper components play once on mount.
- **Remove `SilkFlow`** over pausing it — a second moving background competes with the stage and the frame budget. Owner chose.
- **No Replay counting in this run** over a new endpoint or a hosted analytics script — keeps the run client-only. Owner chose; tracked in #11599.

## ADRs

None — no decision met the ADR bar. Each one can be reversed inside one folder.

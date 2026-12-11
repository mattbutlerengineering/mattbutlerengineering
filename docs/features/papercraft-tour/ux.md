---
stage: ux-design
run: feature:papercraft-tour
date: 2026-12-09
---

# UX: Papercraft tour of the operator loop

## Scenario walkthroughs

### Phone visitor with reduced motion

- Actor and goal: an evaluating operator wants the whole loop and a way to sign in.
- Steps: open the signed-out root; read the headline; scroll through five stills; press Sign In at the top, or follow the night link.
- Result: completes. No Replay button and no animation.

### Replay in the middle of a run

- Actor and goal: an evaluating operator missed stage 2 and wants to start over.
- Steps: during stage 3, press Replay.
- Result: completes. The stage resets to the venue pop-up at once, the caption shows 1 of 5, and play continues from there. Pressing Replay again during stage 1 restarts stage 1.

### Scroll away and back

- Actor and goal: an evaluating operator scrolls to the service night mid-play, then returns.
- Steps: scroll down during stage 2; scroll back up.
- Result: completes. The demo paused off screen and resumes in stage 2. A hidden tab behaves the same way.

### Pause while reading

- Actor and goal: an evaluating operator wants to read the headline without moving art beside it.
- Steps: press Pause during stage 2; read; press Play.
- Result: completes. All motion stops at once, the button reads Play, and play continues from the same point. Scrolling away and back leaves it paused.

### Keyboard and screen reader

- Actor and goal: an evaluating operator who uses no pointer wants the story, the two buttons and Sign In.
- Steps: Tab to Sign In, the night link, Pause, then Replay; read the ordered list of five stages; activate Replay with Enter or Space.
- Result: completes. Focus stays on Replay after it is pressed. Nothing is announced on its own during autoplay.

### Slow load

- Actor and goal: an evaluating operator on a slow connection must not lose their place.
- Steps: open the page; read and press Sign In before the paper art arrives.
- Result: completes. Headline, Sign In and the stage's full height are present at first paint, so late art fills a reserved box and nothing moves.

## Code facts

- Hero — `apps/hospitality/src/components/showcase/ShowcaseHero.tsx`: holds the page's "Sign In" button (shows a busy state with `auth.login.busy`), the `#hero` anchor with `data-scene="hero"`, and the start link to `#prep`. It renders the `SilkFlow` background and a `Hero` at `minHeight="90vh"`.
- Landing — `apps/hospitality/src/components/showcase/ShowcaseLanding.tsx`: the E2E contract needs `data-testid="login-prompt"` and exactly one button named "Sign In" in en-US. The page's light follows the active scene, and a dark preference holds it dark. `TimeRail` shows the active scene, including "hero".
- Layout shift — `apps/hospitality/src/App.module.css`: `.landingContainer` reserves a viewport (#9878).
- Reduced motion — `packages/rialto/src/components/PaperTicket/PaperTicket.tsx`: Paper components expose `data-reduced-motion`.
- Deposits — `services/reservations/src/routes/public-deposits.ts` authorizes the card (manual capture). `apps/hospitality/src/i18n/catalogs/en-US.json` labels the `applied` status "Charged", and the booking copy says the hold is captured only after a late cancel or no-show. No stage-complete step that releases or credits a deposit was found in `services/reservations/src/transitions/`.

## Flows

### Watch the loop

1. The operator opens the signed-out root.
2. Stage 1 starts on its own. Each stage plays in turn and the progress row advances.
3. The demo rests on stage 5. It does not loop.
4. The operator presses Replay, presses Sign In, or scrolls to the service night.

### Pause and play

1. The operator presses Pause. All motion stops and the button reads Play.
2. The operator presses Play. The demo continues from the same point.
3. On stage 5 at rest the Pause button is hidden, and its space stays reserved. If it had focus, focus moves to Replay.

### Replay

1. The operator presses Replay at any time.
2. The stage returns to the venue pop-up and plays from stage 1, even if the demo was paused.

### Reduced motion

1. The operator opens the page with reduced motion on.
2. Five numbered stills with captions show in order. There is nothing to operate.

## Screens

### Opening section, animated

```
  eyebrow
  HEADLINE
  one line of copy
  [ Sign In ]   start the night ->
 +--------------------------------+
 |                                |
 |   paper stage (fixed height)   |
 |                                |
 +--------------------------------+
  3 of 5: A guest books ...
  o  o  *  o  o   [ Pause ] [ Replay ]
```

The same stacked shape on phone and desktop. The progress dots show position and are not buttons.

| Stage     | Art                                                               | Caption (en-US)                                  |
| --------- | ----------------------------------------------------------------- | ------------------------------------------------ |
| 1 Setup   | A paper venue pops up from the page                               | Set up your venue and your deposit               |
| 2 Hours   | Hour slips are pinned on the venue                                | Open your hours                                  |
| 3 Booking | A ticket flies in with a guest name and party of 2; a stamp lands | A guest books, and their card holds your deposit |
| 4 Visit   | The ticket folds into a table tent on a table                     | They're seated                                   |
| 5 Receipt | The tent unfolds and tears off a receipt stamped "No fee charged" | They showed up, so the hold isn't charged        |

- Purpose: understand the loop, then sign in or read on.
- Empty state: none. The content is fixed.
- Loading state: the stage box keeps its full height with the caption row in place. No spinner or skeleton.
- Error state: if the art cannot load or render, the section shows the five stills with captions, or at least the ordered text list. Sign In always works.

### Opening section, reduced motion

```
  eyebrow / HEADLINE / copy / [ Sign In ] start the night ->
  [1 still]  Set up your venue and your deposit
  [2 still]  Open your hours
  [3 still]  A guest books, and their card holds your deposit
  [4 still]  They're seated
  [5 still]  They showed up, so the hold isn't charged
```

A vertical list; a row on wide screens. This layout is chosen at first paint.

- Purpose: the same story without motion.
- Empty, loading and error states: as above.

## Conventions to match

- Keep one "Sign In" button on the signed-out root, with its busy state.
- Keep `#hero`, `data-scene="hero"`, the `login-prompt` test id and the link to `#prep`.
- Keep the section in step with the page's light, including a dark preference, so the nav and `TimeRail` still match.
- Use Rialto Paper components and tokens. Every caption and control goes through the i18n catalogs (en-US, es-MX, fr-CA).
- Screen readers get one ordered list of the five captions. The moving art is hidden from them.

## Dependencies surfaced for Architect

- The `SilkFlow` background belongs to the current hero. Decide whether it stays behind the new section without hurting the frame-rate criterion.
- Pausing off screen and in a hidden tab, and choosing the reduced-motion layout at first paint.
- Which Paper components exist on `main`, and which only on `feat/rialto-paper-family`.
- The retell-test and Replay-counting open questions in `prd.md`.

## Deliberately not designed

- Step controls and clickable progress dots.
- Sound.
- Looping the demo.
- Any change to the scenes below the opening section.
- Final-bill payment.

## Review

- Review: independent (fresh reviewer, given the files).
- High: a visitor with motion on could not pause or stop the autoplay (WCAG 2.2.2). Fixed: Pause/Play button, walkthrough, flow and PRD criterion. The Owner chose this.
- High: caption 3 read as if every booking takes a card hold, but deposits are opt-in per venue. Fixed: stage 1 now shows the operator setting the deposit, and caption 3 says "your deposit". The Owner chose this.

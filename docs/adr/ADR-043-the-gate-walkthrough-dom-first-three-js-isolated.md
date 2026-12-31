---
id: ADR-043
title: The Gate Walkthrough Keeps the DOM as the Source of Truth and three.js in an Isolated Lazy Chunk
status: active
date: 2026-11-28
---

# ADR-043: The Gate Walkthrough Keeps the DOM as the Source of Truth and three.js in an Isolated Lazy Chunk

The Owner approved this in session on 2026-11-28 (tracking issue #10486), with the instruction that the page be functional and easy to use first.

## Context

The Explain page lists each time for a date with the first rule that removed it. A Manager wants to step through every gate of the pipeline (ADR-037) for one request and see the decision at each. The Owner asked for a three.js scene. The hospitality app has no WebGL today; marketing loads three.js for one scene by dynamic import. [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md) allows expressive scenes but keeps limits on accessibility, reduced motion and bundle size, and the app's size check fails any chunk without a budget.

## Decision

1. **The walkthrough opens inside Explain**, under the row of the time it walks, with date, time, party and channel in the URL (`availability/explain?time=…`). It was a route of its own, `availability/explain/walk`, until the Owner merged the two pages on 2026-12-31 (#15351); that address redirects. It replays a real request for the Manager's venue through the pipeline. It is read-only.
2. **The DOM carries every fact.** A stepper, a one-sentence summary and a panel per gate show what was checked, the venue's setting, the result, the reason code and a link to the page that edits that setting. The page opens on the gate that decided the outcome.
3. **The 3D scene is an enhancement.** It shows the eight gates as a passage with the request travelling through it. The canvas is hidden from assistive technology and holds no fact that the panel lacks. Without WebGL, or if the chunk fails to load, a flat strip of the gates takes its place and the page stays fully usable.
4. **three.js is plain three.js in its own lazy chunk.** It is loaded by dynamic import from the scene component, has its own size-limit budget, and a guard fails the build if it is preloaded or imported statically. No react-three-fiber.
5. **The scene follows ADR-033's limits.** Colours come from Rialto tokens and follow the theme. Motion happens only on a step change, goes through `useMotionPreset()`, and reduced motion cuts straight to the gate. There is no ambient loop. The renderer pauses when hidden and disposes on unmount.

## Consequences

- A Manager on any device, with or without WebGL, gets the same answers.
- Tests assert on the DOM. Visual baselines run with reduced motion and a fixed clock, so the canvas is static in the shot.
- The app gains a dependency of roughly the size marketing already pays for, paid only by visitors who open the walkthrough.
- The page depends on the pipeline's per-gate record, so it ships after the engine work.

## Alternatives Considered

- **Put the decisions inside the 3D scene.** It fails screen readers and reduced motion, and text in WebGL is hard to read and to translate.
- **react-three-fiber.** It adds a second dependency and a reconciler for a scene with one camera path. Marketing's plain three.js scene is the precedent.
- **No 3D, a styled list only.** It meets the functional need. The Owner asked for the scene; keeping it an enhancement gets both.

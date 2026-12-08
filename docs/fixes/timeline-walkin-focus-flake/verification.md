---
stage: verify
run: maintenance:timeline-walkin-focus-flake
date: 2026-12-07
intake: "#11360"
---

# Verification: TimelinePage walk-in focus assertion flakes on animation-frame timing

## Success criterion

Defect.md's done criterion: the assertion no longer depends on
animation-frame timing. Work item 3's accept criterion: 25 consecutive
green repeats of the touched describe blocks.

## Evidence

Ran the full `TimelinePage.test.tsx` suite (which contains both touched
describe blocks: "Seat now while viewing another day returns focus to
the opener" at `:2378`, home of the rewritten race test at `:2448`, and
every other `toBe(walkIn)`/`document.activeElement` site swept in item 2)
25 times in a row:

```
pnpm --dir apps/hospitality exec vitest run src/pages/TimelinePage.test.tsx
```

25 of 25 runs passed, 0 failures, total 85.1s wall time (2.9s-5.1s per
run). No flake reproduced across the repeats.

## Conclusion

Item 3 (stability evidence) is satisfied. The rewrite from a fixed
two-`requestAnimationFrame` flush to `waitFor`-polling (item 1) removes
the timing dependency the root-cause hypothesis named, and the sweep
(item 2) found no other fixed-frame focus assert in the file. Checked
off in `defect.md`.

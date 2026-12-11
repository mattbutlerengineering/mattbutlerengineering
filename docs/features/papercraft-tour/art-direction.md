---
stage: architect
run: feature:papercraft-tour
date: 2026-12-11
---

# Art direction: layered cutout

Owner direction, 2026-12-11. The tour should look like cutout animation, not flat vector shapes. References the Owner supplied: the fishing boat on scalloped paper waves in https://flick.art/blog/cutout-animation, and a layered paper forest that changes light between shots. Build it in layered SVG and CSS, with no raster art and no video. This replaces the flat look implied by `breakdown.md` item "Stage art and stills". The stages, timings, controls and reduced-motion rules in the PRD do not change.

## What to copy from the references

- **Depth from stacked planes.** Four or five card layers per stage (backdrop, two mid planes, the subject, a foreground strip). Each plane casts a soft shadow on the plane behind it, offset down and slightly right, as if lit from above by a rostrum lamp.
- **Cut edges.** Planes end in scalloped strips (waves, hills, awnings) or torn edges. Build edges as SVG paths with a small seeded wobble, so they look cut by hand and render the same every time. Never a perfect circle or straight line on a large shape.
- **Paper grain.** One shared SVG `feTurbulence` grain, low contrast, multiplied over each plane's colour. A slightly different tint per plane. No images.
- **Jointed puppets.** The host and the guest are flat pieces (head, body, upper arm, forearm, legs) joined at the shoulder, elbow and knee by small brass pins drawn as circles. Limbs rotate around the pin with CSS transforms.
- **Hung props.** Light props (a pendant lamp, a bird, a paper clock) hang from visible thin threads and sway a few degrees.
- **Stepped motion.** Move pieces at 8 to 12 poses a second with `steps()` easing, not smooth curves, so it reads as frame-by-frame cutout work. Slow drift of a whole plane (parallax of 2 to 6 px) may be smooth.
- **Light change between stages.** The Instagram forest shifts from warm to cold light. Do the same across the five stages: a tint overlay and shadow colour per stage, set by one custom property.

## Constraints that stay

- The art is `aria-hidden`. Captions carry the meaning.
- Pause stops every animation, and Replay restarts from the venue pop-up (PRD).
- Reduced motion shows the five stills with captions and animates nothing.
- Tour art stays within the PRD's 60 fps budget on a 4x CPU-throttled mobile profile. Animate only `transform` and `opacity`. Keep shadows on static planes. If a plane count or filter breaks the budget, cut planes before cutting the grain.
- Colours come from the rialto tokens (speakeasy, royal, gen-z direction). Never reduce text contrast for the look.
- The grain filter is defined once per tour, not once per plane.

## Out of scope

Generated images, video, sound and a WebGL scene.

## Done looks like

Side by side with the two references, a reviewer can name the same four things in the tour: layered planes with shadows, cut edges, pinned limbs and stepped motion.

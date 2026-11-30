---
stage: idea
run: feature:resource-identity
date: 2026-11-29
---

# Idea: Resource identity (icon and color per resource)

> create icons for each of our resources. For each of the resource, I want to display the icon with next to each resource on the terminology page. Include these icons next to each term on our side navigation.

Later additions from the same conversation, in the Owner's words: "can we also assign each resource a uniquely identifying color? Make it easy to glance and see the color and icon to determine which resource is displayed." and "Every place in our app if possible. Could we also theme different components that display a resource?"

## Problem

It is hard to glance at the app and understand a concept, term or resource. Pages and resources look alike, so a person has to read text to learn what they are looking at. Icon and color are secondary reinforcement to the text, never a replacement for it.

## Who has it

Every signed-in user. First-time and occasional users gain most, because they have no learned habit of where things are. Today everyone reads labels and page headings to confirm where they are. The Owner wants more differentiation between pages.

## Why now

The glossary work gave each concept one stable name, and the Terminology page (#10031) and its sidebar link (#10209) just shipped. Icon and color can attach to settled concepts without a later rename.

## Evidence

Anecdote only: the Owner's own judgement. No user comment, support question or measurement backs it. No outside research was run.

## Ambition rung

Chosen: Showstopper, in the Owner's words: "the same icon and color wherever a resource appears, such as page headers, tables, cards and the command palette. Components that display a resource take on its color. When you click Floor Plan in the sidebar, the page header and cards turn the Floor Plan color and show its icon, so you know where you are before reading."
Not taken: Solid: one icon and color per resource, shown only on the Terminology page and in the sidebar; Moonshot: each venue picks its own icon and color per resource, carried through every screen and guest-facing surface
Demo: pass — click Floor Plan in the sidebar and the header and cards turn its color and show its icon
Removes a step: pass — a person no longer reads a label to confirm which resource a screen is about
Only this product: pass — the glossary modules and the term relations name this product's own concepts
Achievable: pass — riskiest piece is a palette of distinct, accessible colors for about 20 resources in light and dark themes; the spike below could prove it

## The demo

Before, the Floor Plan page and the Services page look alike and the user reads the heading to tell them apart. After, clicking Floor Plan turns the header and cards the Floor Plan color with its icon, and Services shows a different color and icon.

## Riskiest piece + spike

The palette. The en-US catalog lists 31 terms under `terminology.terms`. Some are actions (pause, reopen, resume, undo), so the resource count is lower, near 20. That is more than the roughly dozen colors people can tell apart at a glance. Spike of about two days: pick the resource list, build a swatch-and-icon sheet in light and dark themes, check contrast against the rialto tokens, and tint one shared page header by resource on one route.

## Cheapest kill test

Render the swatch-and-icon sheet with every label hidden. Let each tester spend two minutes on the labelled version first, then ask them to name each hidden chip (learned recall, changed 2026-11-29 by the Owner: icon and color reinforce text through learning, so a cold test is informational only). If many pairs get confused, color alone cannot carry identity and the idea must lean on icon shape or other styling.

## Solution hunch

One registry maps each resource to an icon and a color token. The Terminology page, the sidebar, page headers, tables, cards and the command palette read from it. Components that show a resource take its color through a token. Sidebar items with no matching resource get a plain utility icon. If colors look too similar, add other visual styling, such as shape, pattern or border treatment.

## Success in one sentence

"Our application makes it really obvious which resource is being modified and users can quickly learn how everything works and fits together."

## Unknowns & risks

- Palette capacity: about 20 resources against a dozen distinguishable colors, plus contrast in light and dark themes and fit with the brand tokens. The Owner's fallback is other visual styling when colors look too similar.
- Pages that show several resources, such as Availability: no rule yet for which resource's color tints the page. This is the Owner's second biggest concern.
- Learning how resources fit together: icon and color name a resource but do not show its relations. This half of the success sentence may need linked colors or the Terminology diagram, and the hide-the-text check does not measure it.
- Visual baseline churn: theming shared components will change many screenshots, and baselines regenerate only on the Linux runner. Listed by the Owner as not a main concern.
- Evidence is the Owner's judgement alone.

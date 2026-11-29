---
stage: idea
run: feature:floor-plan-chat
date: 2026-11-29
origin: GitHub issue #10620
---

# Idea: Floor plan by chat and by photo

> allow updating the floorplan using ai chat. Allow adding / removing tables / etc. allow uploading an image of the floorplan and generating tables, etc.

## Problem

A venue manager who builds or changes a floor plan places and edits every table by hand, one at a time, in the floor plan editor. A venue that already has a plan on paper, a PDF or a photo retypes it from scratch. Both jobs are slow and repetitive, and they sit between the manager and a bookable room.

## Who has it

Venue managers and owners, at setup and whenever the room changes. Today they drag and edit tables in the editor, and they retype any existing plan by hand. Anecdote: this is the author's own observation of the editor and of the venue onboarding flow. No venue has been interviewed.

## Why now

The hospitality roadmap is chat first (#9497). Chat-first onboarding (#9381) already established the pattern of typed patches under a cost ceiling. The venue onboarding run (`venue-onboarding-floor-plan`) made table placement a first-launch step, so the manual cost now lands on every new venue.

## Evidence

- Anecdote: the author's own use of the floor plan editor.
- Anecdote: the venue onboarding run made table placement part of launch.
- No outside evidence exists. No customer quote, support ticket or usage data has been gathered. Its absence is recorded as an unknown, not as a finding.

## Ambition rung

Chosen: Showstopper, in the user's words: "allow uploading an image of the floorplan and generating tables, etc."
Not taken: Solid: chat adds, removes and edits tables with preview and approve, with no image import (not seeded, it is contained in the pick); Moonshot: the AI reads a walkthrough video or scan of the room, keeps the plan in sync, and suggests layouts that fit more covers (seeded to the backlog)
Demo: pass — a manager uploads a floor plan image and sees the tables, seats and sections drawn on the canvas
Removes a step: pass — the manager no longer places every table by hand
Only this product: pass — the venue's own tables, sections, reservations and editor context, which a generic image tool does not hold
Achievable: pass — riskiest piece is the model misreading layouts; a two-day spike on 10 real images proves or kills it

## The demo

Before: a manager with a photo of their room drags in each table and sets its seats. After: the manager uploads the photo, sees the tables drawn on the canvas, then says "make the patio tables 2-tops" in chat and approves the preview.

## Riskiest piece + spike

The configured model (`claude-haiku-5-5`, Owner decision 2026-11-29) may misread real floor plans (hand drawn, low contrast, partial). Spike of about two days: run 10 real floor plan images through the model with a draft table schema, and count the tables a manager would have to fix by hand.

## Cheapest kill test

Run 10 real floor plan images through the configured model. If fewer than 7 reach "approved in under 5 minutes with at most 20 percent of tables fixed by hand", kill or re-scope the image import and keep chat edits.

## Solution hunch

The existing hospitality chat becomes floor plan aware through page context and gets floor plan tools. Chat and image import both produce typed patches. The manager sees a diff of tables added, removed and changed, and nothing saves until they approve. Removing or moving a table with upcoming reservations is blocked and lists the bookings. Image upload accepts PNG, JPEG and WebP up to 10 MB, and the image is deleted after the import. The configured model (`claude-haiku-5-5`) reads the image under a per-import cap (about $0.10, set at PRD), and chat edits use the cheap model. Settled in #10620.

## Success in one sentence

A manager uploads a floor plan image and approves a bookable plan in under 5 minutes, fixing at most 20 percent of the tables by hand.

## Unknowns & risks

- No outside evidence that managers want this. Cheapest check: show the demo to one venue.
- Model accuracy on real, messy floor plans is unmeasured. This is the most likely way the image half dies.
- Whether the agent service already has floor plan tools is unchecked.
- Per-import cost against the $0.10 suggestion is untested.
- Table positions from an image have no scale. How the plan maps to the canvas is undecided.

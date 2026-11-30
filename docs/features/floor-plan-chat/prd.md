---
stage: prd
run: feature:floor-plan-chat
date: 2026-11-29
ux: required
assumptions:
  [
    Per-import dollar cap for the image read set at $0.10 (the brief's suggested figure,
    set at PRD as the brief directs),
    Actors limited to venue manager and venue owner since idea.md names only those; both share one role for this feature,
    Success numbers (5 minutes,
    20 percent,
    7 of 10 images) taken verbatim from the brief and idea.md; no further target set for chat edits,
    Chat-edit latency and accuracy targets left unset because the brief gives none; recorded under Open questions,
    Image import counts as failed for a given image when the manager abandons it or fixes more than 20 percent of tables by hand,
  ]
---

# PRD: Floor plan by chat and by photo

## Problem statement

A venue manager builds or changes a floor plan by placing and editing every table by hand in the floor plan editor. A venue with a plan on paper, a PDF or a photo retypes it from scratch. Both jobs are slow and repetitive, and they stand between the manager and a bookable room. Evidence is the author's own observation only; no venue has been interviewed.

## Solution

The existing hospitality chat becomes floor plan aware. A manager can ask it to add, remove or edit tables and their seats, and can upload a floor plan image to have tables proposed. Every change, from chat or from an image, is shown as a preview of tables added, removed and changed. Nothing saves until the manager approves. Only accepted tables are saved. A table with upcoming reservations cannot be removed or moved, and its seats cannot drop below the party size of an upcoming booking. While any row is blocked the whole proposal is refused: Apply is disabled, nothing saves, and each blocked row lists the affected bookings and says how to fix it. Images are PNG, JPEG or WebP up to 10 MB and are deleted after the import. Each image import has a spend cap of $0.10, its cost is logged, and image import draws on its own daily budget of $2 per day, separate from the shared daily spend ceiling, which stays unchanged. Image import uses the model already configured for the agent (`claude-haiku-5-5` on the Anthropic provider) and ships behind a flag that stays off until the Owner records the vendor's data terms in #10620.

## Actors

- **Venue manager** — runs the floor plan day to day; edits it at setup and whenever the room changes.
- **Venue owner** — sets up a new venue and its first floor plan; same permissions as the manager for this feature.

## User stories

1. As a venue manager, I want to ask the chat to add, remove or edit tables and their seats, so that I do not drag and edit each one by hand.
2. As a venue manager, I want to see a preview of tables added, removed and changed before anything saves, so that I can catch a wrong change.
3. As a venue manager, I want to accept or reject proposed tables individually, so that only the ones I trust are saved (a proposal with any blocked row cannot be applied until it is fixed).
4. As a venue manager, I want to upload a photo or image of my floor plan and get tables proposed, so that I do not retype a plan that already exists.
5. As a venue manager, I want the chat to refuse a proposal that removes or moves a table with upcoming reservations, or cuts its seats below an upcoming party size, list those bookings and tell me how to fix it, so that I never silently break a booking.
6. As a venue owner, I want to set up a first floor plan from an image, so that a new venue is bookable quickly.
7. As a venue manager, I want a clear message when an image is too large, the wrong type, or unreadable, or when the cost cap stops an import, so that I know what to do next.

## Success criteria

- [ ] The demo runs as written: a manager uploads a floor plan image and sees the tables and seats drawn on the canvas; then says "make the patio tables 2-tops" in chat and approves the preview. (Before: dragging in each table and setting its seats. After: upload the photo, see the tables drawn, ask for the change in chat, approve.)
- [ ] On 10 real floor plan images, at least 7 reach an approved, bookable plan in under 5 minutes with at most 20 percent of tables fixed by hand. Fewer than 7 kills or re-scopes the image import and keeps chat edits.
- [ ] Chat edits to tables and seats (add, remove, edit) produce a preview diff; no table changes in the venue's saved plan before the manager approves, and rejecting the preview leaves the plan unchanged.
- [ ] Only tables the manager accepted from an image proposal are saved.
- [ ] Removing or moving a table that has upcoming reservations, or reducing its seats below an upcoming party size, is blocked. While any row is blocked the whole proposal is refused: Apply is disabled and nothing saves. Each blocked row lists every affected booking and says how to fix it (move or cancel the bookings, or ask chat to leave that table alone; keep seats at or above the party size, or move the booking first). A table with none can be removed, moved or reduced.
- [ ] Uploads of PNG, JPEG and WebP up to 10 MB are accepted; a PDF, any other type, or a file over 10 MB is rejected with a message before any model call.
- [ ] The uploaded image is no longer stored once the import finishes or is abandoned.
- [ ] Each image import's model spend is capped at $0.10; an import that would exceed the cap stops with a message and saves nothing.
- [ ] Each image import logs its cost, and image import's own daily budget of $2 per day blocks imports once reached. The shared `GEN_DAILY_CEILING_USD` is unchanged.
- [ ] Image import is behind a flag that stays off until the Owner records the vendor's retention and training terms in #10620.
- [ ] The chat panel and import flow meet the repo's Rialto UI rules (keyboard operable, labelled controls, 44px touch targets).

## Out of scope

- PDF import.
- Walls and sections: this run proposes tables and seats only, for both chat and image import.
- Reading a walkthrough video or room scan, or keeping the plan in sync with the room.
- Layout optimisation or suggesting layouts that fit more covers.
- Reassigning bookings from a blocked table.
- A new chat panel; the existing hospitality chat is used.
- Changes to the legacy availability ordering (#10476).

## Open questions

- Do managers actually want this? Cheapest check: show the demo to one venue — the author.
- How accurate is the configured model on real, messy floor plans? Answered by the 10-image spike (about two days) before the image half is built out — the author.
- Does the agent service already have floor plan tools? Architect checks the codebase.
- Does about $0.10 per import hold at real image sizes? The spike measures it; the cap may need revising — the author.
- Anthropic's retention and training terms for API inputs: the Owner confirms them and records the answer in #10620 before image import is enabled.
- How is an image with no scale mapped to the editor canvas? Architect decides.
- What accuracy and latency bar applies to chat edits? The brief sets none; the author can set one at Verify.

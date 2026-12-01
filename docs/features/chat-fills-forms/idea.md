---
stage: idea
run: feature:chat-fills-forms
date: 2026-11-30
assumptions:
  - "Work-in-flight check: ran. No unmerged branch, worktree or open PR carries run artifacts for this surface. Related, not duplicate: the onboarding chat shipped in #9532, #9381 is open and blocked, and the unmerged branch docs/chat-first-hospitality-idea holds a brief whose Moonshot overlaps this one."
  - "`last30days` was not offered or run. Evidence is the Owner's own usage."
---

# Idea: Chat that fills any staff form

> for any page that has a form, I want to include an ai chat window where someone can do all of the work in chat but it populates the form fields like our onboarind wizard.

## Problem

Staff describe an outcome in their head, such as "6 for the Garcias Friday at 7, window". The form makes them translate it into several fields one at a time. In the Owner's words, saying the outcome is easier than configuring multiple fields.

## Who has it

Managers and hosts on the signed-in hospitality forms: new reservation, walk-in, edit reservation, guest drawer, menu editor, and table and floor plan dialogs. They fill every field by hand today, often during service. The guest booking widget and waitlist join form have the same shape and are seeded for later.

## Why now

The onboarding chat (#9532) fills the wizard step forms through typed patches, so the pattern exists in the repo. Chat elements render reliably inline. The Owner has now used it and wants it on every form.

## Evidence

_Anecdote._ The Owner's own usage: "saying my outcome is easier than configurating multiple fields." No outside evidence was gathered and there are no real venue users yet. The pattern is proven only on onboarding, and the live kill test for that route is still pending (`docs/features/chat-first-hospitality/kill-test.md`).

## Ambition rung

Chosen: Showstopper, in the user's words: "do all of the work in chat but it populates the form fields like our onboarding wizard"
Not taken: Solid: a chat panel on each staff form that fills only what the user typed; Moonshot: one app-wide chat that opens the right form on any page and fills multi-form flows
Demo: pass — type "6 for the Garcias Friday at 7, window" and watch the new-reservation dialog fill, with each filled field highlighted
Removes a step: pass — staff no longer fill fields one by one
Only this product: pass — the chat uses the venue's guest records, availability and floor plan tables
Achievable: pass — riskiest piece is a per-form registry that maps a form's schema to a patch tool checked by that form's existing validator; two-day spike: one registry entry for `NewReservationDialog` that reuses the onboarding patch-and-validate flow

## The demo

Before, the host opens the new-reservation dialog and fills guest, party size, date, time and table by hand. After, they type one sentence and see the dialog fill itself with the matched guest, an open slot and a table, then review and press save.

## Riskiest piece + spike

Each form needs its fields exposed to the chat as a typed patch, and the model must match real venue data (guest, slot, table) without guessing. Spike, about two days: one registry entry for `NewReservationDialog` that dispatches a validated patch into the form state, reusing `gen-onboarding-tools.ts` and `useOnboardingChatState.ts`, with no server write.

## Cheapest kill test

Mount the chat on the new-reservation dialog with one patch tool. Run ten phrasings of a reservation request against seeded guests, slots and tables. More than two wrong or rejected patches in ten means extraction is too weak at the cheap model's price.

## Solution hunch

A chat panel beside each staff form, driven by a small registry that declares the form's fields and validator. Each turn makes one cheap tool call that returns a patch, validated before it lands. The model never generates form UI. The chat never saves: the form's own save button stays the only write.

## Success in one sentence

On every staff form, I can say the outcome in one message and the form is filled correctly, so I only review and press save.

## Unknowns & risks

- The onboarding kill test (#9381) has no live result, so the pattern is unproven at the cheap model's price.
- Guest-name ambiguity: two guests named Garcia. The chat must ask, not guess.
- Cost per form turn is unmeasured, and the ceiling number is unset.
- Fitting a chat beside dialogs and drawers on mobile is undesigned.
- "Every form" has no agreed count. PRD must list which forms are in the first run.
- Overlap with the unmerged `chat-first-hospitality` run: the PRD must say which run owns the shared chat plumbing.

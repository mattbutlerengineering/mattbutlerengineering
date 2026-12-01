# Autorun brief: chat-fills-forms

run: feature:chat-fills-forms
stop-after: decompose
date: 2026-11-30

## What and why

A "Fill with chat" panel on four staff reservation-side forms: new reservation, walk-in, edit reservation and guest drawer. The user states an outcome, the chat fills the form's fields through validated typed patches and marks them, and the user presses the form's own save button. Inputs for the idea-stage questions are in `idea.md`, requirements in `prd.md` and screens in `ux.md`. Do not re-ask them.

## Scale

Feature run, slug `chat-fills-forms`. Rung: Showstopper. Idea, PRD (`ux: required`) and UX Design are done and committed on `docs/chat-fills-forms-idea`. Autorun starts at Architect.

## Decided (2026-11-30)

1. Ownership: this run builds on the shipped onboarding chat (#9532) and extracts the shared parts itself (patch seam, filled-field mark, chat panel wiring). It does not wait on the unmerged `chat-first-hospitality` run.
2. Implement is gated on the onboarding kill test (#9381). Decompose puts a first work item in the breakdown: run the kill test live and record the result in `docs/features/chat-first-hospitality/kill-test.md`. No later work item starts before it passes. Architect and Decompose run now.
3. The dollar ceiling per filled form is not set now. Architect names it as an open input and the first work item's cost lines decide it. The existing daily spend cap stays the only limit until then.
4. The chat never saves. The form's own save button is the only write (PRD).
5. The guest drawer's Fill with chat button enters edit mode (UX scenario 6).
6. The new-reservation form has no opening-hours validator. Architect must decide between a check on open slots from `useOpenTimes` and a new validator, and say which PRD criterion wording follows.

## Scope

In: the four forms above, with the chat panel, filled-field marks, validators on every patch, cost logging through `logGenCost`, phone and desktop layouts, localization of every new string.
Out: guest booking widget and waitlist join, menu, table and floor plan forms, saving from chat, an app-wide chat, a new cost ceiling, fixes to the onboarding chat itself.

## Success criteria

As in `prd.md`: 8 of 10 fixture phrasings per form, a question on ambiguous guests, no write before the user saves, the demo runs as written.

## Constraints

Reuse `OnboardingChat.tsx`, `FilledField.tsx`, `gen-onboarding-tools.ts` and `gen-route-factory.ts` cost plumbing. Hospitality rules apply: rialto components, `var(--rialto-*)` tokens, `.js` import extensions, i18n catalogs in en-US, es-MX and fr-CA (`pnpm check:i18n-catalogs`). Match the existing state styles (react-hook-form, `useState`, `useFormState`).

## User-facing surface

Yes. The PRD records `ux: required`.

## Tracker

No mirror. Tracking issue #10754 only. Breakdown items carry no tracker references and no issues are filed.

## Release authorization

No. Prepare and stop. Not reached with `stop-after: decompose`.

## operate

skip

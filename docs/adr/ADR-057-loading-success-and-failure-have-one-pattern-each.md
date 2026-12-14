---
id: ADR-057
title: Loading, Success and Failure Have One Pattern Each
status: active
date: 2026-12-13
---

# ADR-057: Loading, Success and Failure Have One Pattern Each

Decides #11978. Builds on [ADR-049](ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md) (page body state) and [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md). Gaps: #11945, #11946.

## Context

Feedback is built screen by screen, so one job gets different treatment: a skeleton here, a spinner there; a toast or an inline Alert for the same save. Venues feel an unpredictable product, and screen-reader users hear it inconsistently.

Baseline, counted on 2026-12-13 as non-test `apps/hospitality/src/**/*.tsx` files using each pattern: `isLoading` 87, `<Skeleton` 47, `SkeletonGroup` 33, `PaperLoader` 1, `Handshake` 7, `Spinner` 1, `Progress` 1, `useToast` 13, `ErrorRetryBanner` 42, `variant="error"` 47, `<Banner` 4, `role="alert"` 15, `role="status"` 59, `<EmptyState` 25. Skeleton is the dominant loading pattern. Counted depth-aware (a Skeleton nested in a `SkeletonGroup` is announced), 15 files still hold a bare Skeleton. Six files confirm a save with an inline success Alert, and ten raise error toasts.

## Decision

Loading:

| Scope                      | Pattern                                           | Use X when, not Y                                                                     |
| -------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Page first load            | `Skeleton` inside `SkeletonGroup`                 | The layout is known. Not a spinner, which hides the shape.                            |
| Region refresh             | Keep old content; `SkeletonGroup` only when empty | Content exists. Not a blank flash.                                                    |
| Action in flight           | `Button isLoading` (`aria-disabled`, focus stays) | The user pressed it. Not a toast. Announcement is opt-in through `announce`.          |
| Branded wait, guest-facing | `PaperLoader` (`role="img"`, needs `aria-label`)  | A long unknown wait on a guest surface (booking time slots). Not dense staff screens. |
| Auth and session exchange  | `Handshake` (`role="img"`, needs `aria-label`)    | Sign-in, callback, sign-out, session expiry. Not data loading.                        |
| Known length               | `Progress`                                        | You can say how far along it is. Not an indeterminate spinner.                        |
| Small inline pending       | `Spinner` with a `label`                          | A control-sized wait beside kept text (LocalePicker). Not a page.                     |
| Delay                      | `useDelayedLoading`: show nothing under 200 ms    | Fast loads. Wired into two cards so far; other screens adopt it in follow-ups.        |

`SkeletonGroup` carries the Skeleton announcement (`role="status"`, `aria-busy`); a bare Skeleton is silent. `PaperLoader` and `Handshake` are announced by their `aria-label`, so the label names the wait ("Finding tables"), not the widget.

Success:

| Scope                 | Pattern                                             | Use X when, not Y                                                               |
| --------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
| Save, create, send    | `Toast`, polite, 4000 ms (the default), dismissible | The user stays on the page. Not an inline success Alert that stays.             |
| Page changes          | The page change itself                              | Navigation shows the result. No extra toast.                                    |
| Undo                  | `Toast` `action` ({ label, onClick })               | A short, reversible result. Invoking it runs `onClick` and dismisses the toast. |
| Background completion | `Toast`, polite                                     | Work finished while the user was elsewhere. Not a Banner.                       |

A Toast leaves by itself after `duration` (default 4000 ms; `0` keeps it until dismissed) and always has a dismiss button. Copy is one sentence, past tense, 60 characters or fewer, as in `packages/rialto/docs/content/` (voice-and-tone, component-text, message-templates).

Failure:

| Scope              | Pattern                                              | Use X when, not Y                                                                |
| ------------------ | ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| Field              | Field error text on the control                      | One field is wrong. Not a Toast.                                                 |
| Form               | Error `Alert` above the form                         | Several fields or a rejected submit.                                             |
| Request (read)     | `ErrorRetryBanner` with Retry                        | A read failed and retry can work.                                                |
| Permission refusal | Inline `Alert` in the region, with who can change it | The user may not do this action here. Not an error page: the route itself works. |
| Not found          | Error page or `EmptyState` with a next step          | The route or record is the problem. Not an Alert on a blank page.                |
| Offline            | `Banner` saying what still works                     | The whole page is affected. Not a Toast, which vanishes.                         |
| Late or background | `Toast` `variant="error"`, only if mirrored          | The failure happened off-screen. Never the only copy of an error.                |

Banner, Toast or Alert: a `Banner` is page-wide state, one per page, at the top (`error` and `warning` are `role="alert"`, `info` and `accent` are `role="status"`). An `Alert` is about one region (`error` and `warning` are `role="alert"`, `info` and `success` are `role="status"`). A `Toast` is a moment (`error` goes to the assertive live region, every other variant to the polite one).

Empty and chat:

| Scope                      | Pattern                                                                                                | Use X when, not Y                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty                      | `EmptyState`                                                                                           | Nothing exists yet. It is not an error. It does not announce today (open decision).                                                                                                                  |
| Chat, awaiting reply       | Three dots, hidden from assistive tech; the panel's one `role="status"` region says "Generating reply" | The model has not started. Not a Skeleton.                                                                                                                                                           |
| Chat, tool running         | `AgentActivity` step rows; the panel's status region says the friendly tool step                       | A tool is in flight. The label is a friendly name, never the internal tool name.                                                                                                                     |
| Chat, agent saved a change | `UndoToast`, not `Toast`                                                                               | The server says the write is undoable. It has a stated window, pauses dismissal while focused, and speaks through its own title and status `role="status"` regions: the chat has no `ToastProvider`. |
| Chat, tool failure         | A plain sentence in the assistant reply                                                                | A tool call failed. Say what did not go through ("That did not go through."), never the server reason.                                                                                               |
| Chat, refusal              | Blocked-action sentence, `role="alert"`                                                                | The server denied a tool. Name the action in words, not the tool id or policy reason.                                                                                                                |
| Chat, network drop         | Error bubble with "Try again"                                                                          | The stream died. Retry is held while another confirmation is pending.                                                                                                                                |

Rules:

1. **Every `Skeleton` sits inside a `SkeletonGroup`.** Enforced by `loading-state-ratchet.test.ts`.
2. **Error is assertive, everything else polite.** `role="alert"` only for a failure the user must act on; `role="status"` for loading and success.
3. **Error Alerts are not dismissible** (#11975). They clear when the cause clears.
4. **A pending control stays focused and is `aria-disabled`**, with the click guarded. A pending dialog ignores Escape and backdrop.
5. **Copy never shows a server reason or an internal tool name.** Say what happened and what to do, in the voice and limits of `packages/rialto/docs/content/`.
6. **A save is confirmed by a Toast, not an inline success Alert.** Enforced by `loading-state-ratchet.test.ts`. Exception: a status the page itself reads on every visit (a guest's accepted proposal link, `ProposalPage`) is page state: it renders as a `role="status"` Card, not a Toast and not an Alert.
7. **A Toast is never the only copy of an error** (message-templates). Not mechanically enforced; #11994 reviews today's error toasts.
8. **200 ms is a target, not a rule.** `useDelayedLoading` (`apps/hospitality/src/hooks/`) implements the delay and is wired into `TeamRolesCard`, `AccessTokensCard`, `ReservationList` and `RegularsClubPanel`; elsewhere the placeholder still shows at once (#11992).

Open decision, empty announcement: `EmptyState` has no live region. A `role="alert"` attempt was reverted from #11975 because an assertive announcement on every empty list is noisy and broke `TimelineEmptyNight`. Any answer must be polite or caller-owned; this ADR does not mandate `role="alert"`.

Toast has no pause on hover or focus (a gap on its guidance page).

## Measured deviations

Counted with `git grep` on `apps/hospitality/src`, non-test, on 2026-12-13.

| Pattern                                    | Count                  | Follow-up |
| ------------------------------------------ | ---------------------- | --------- |
| Bare Skeleton (outside `SkeletonGroup`)    | 15 files               | #11990    |
| Inline success Alert for a save            | 6 files                | #11993    |
| Error toast, to review for a mirrored copy | 10 files               | #11994    |
| Spinner or other non-Skeleton loader       | 3 files, all justified | none      |
| No 200 ms delay anywhere                   | n/a                    | #11992    |

Appendix, files per pattern:

- Bare Skeleton: AvailabilityAgenda, AvailabilityCalendar, TimelineSkeleton, AdminPage, AvailabilityClosuresPage, AvailabilityExplainPage, AvailabilityHoursPage, AvailabilityHubPage, AvailabilitySeasonalComparePage, AvailabilitySeasonalEditorPage, AvailabilitySeasonalListPage, AvailabilitySpecialDatesPage, AvailabilityWalkPage, FloorPlanEditorPage, ReservationsPage.
- Inline success Alert: RegularsClubPanel, VenueProfileCard, TonightNoteCard, ProfilePage, ProposalPage, SettingsPage.
- Error toast: ClearChangesDialog, OnlinePausedBanner, ReopenClosureDialog, closure-actions, stranded-revert, WaitlistClosedNotice, useApproveAutopilotMove, useBookingRulesUndo, useSSESync, TimelinePage.
- Non-Skeleton loaders: LocalePicker (`Spinner`), TimeSlotPicker (`PaperLoader`), LaunchStagePanel (`Progress`); each fits a row above.

## Enforcement

Enforced by `loading-state-ratchet.test.ts`, each with a shrinking per-file baseline: rule 1 (bare Skeleton), rule 6 (inline success Alert) and a spinner guard (`Spinner`, `PaperLoader` and `Progress` only in the three files the table justifies). Not enforced: rules 2 to 5, 7 and 8, and the failure table. Rule 3 is held by the Alert component itself. Rules 2, 4 and 5 live in component behaviour and tests, rule 7 in review.

## Consequences

- A screen author, or an agent, picks a pattern from the tables without guessing.
- Deviating screens are in the baselines and the follow-up issues, not fixed in this PR.
- The baselines only shrink; a new deviation fails the test with the file named.

## Alternatives Considered

- **A lint rule.** Needs type-aware JSX analysis; the file-count ratchet matches `style-scales.test.ts` and is cheap.
- **Fix all deviations here.** Out of scope: this ADR decides, screens follow.
- **Mandate `role="alert"` on EmptyState.** Rejected for now: too noisy.

## See Also

- `apps/hospitality/src/loading-state-ratchet.test.ts`, `packages/rialto/docs/components/{Alert,Banner,Toast,Skeleton,Button,ConfirmDialog,EmptyState}.md`, `packages/rialto/docs/decision-tree/index.md`, `docs/ui-quality/responsive.md`.

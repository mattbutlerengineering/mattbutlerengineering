# ADR-044 refusal audit (hospitality app)

Issue #10646. Source: `origin/main` at the time of writing, `apps/hospitality/src` plus the en-US catalog
(`i18n/catalogs/en-US.json`). Rule under audit: anywhere the UI tells a user no, it also says what to do
next, with a control or link where one exists.

**Method.** Swept `lib/describe-api-error.ts` (the shared API-error voice) and the en-US catalog for
refusal wording (can't / isn't / unavailable / already / must / required / blocked), then opened the
render site of each candidate. ~240 catalog strings matched; most are validation hints that name the fix
inline ("Choose at least one day") and pass.

**Ranking** is by how often the surface is reached, judged from the flow, not from telemetry (none was
read). Verdict: **path** = offers a next step; **none** = dead end; **text-only** = names the step in
words, no control although one exists.

| #   | Surface (file)                                                                                                                                    | Message                                                          | Verdict   | Frequency                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------- | ----------------------------------------- |
| 1   | `components/reservations/StaffCheckNotice.tsx:40` (`newReservation.check.hardHeading`)                                                            | "Can't book: {{message}}" (closure, paused channel, table clash) | none      | every phone booking that hits a hard rule |
| 2   | `components/manage-reservation/ChangeBookingDialog.tsx:158` (`manageReservation.change.errors.*`)                                                 | "…can't be changed online. Please contact the venue."            | text-only | guests changing a booking with deposit    |
| 3   | `components/availability/revert-error.ts:20` (`availability.undo.errors.guests-notified`, `already-reverted`, `not-revertable`, `invalid-config`) | "This change can't be undone."                                   | none      | managers undoing availability edits       |
| 4   | `components/venue-onboarding/launch-sequence.ts:268` (`onboarding.stagePanel.venueCapReached`)                                                    | "…reached the limit of 10 venues…"                               | none      | rare, once per account                    |
| 5   | `components/venue-onboarding/BasicInfoStep.tsx:51` (`onboarding.basicInfo.errors.slugTaken`)                                                      | "A venue with this slug already exists"                          | none      | every new venue, common collision         |
| 6   | `components/venue-theme/VenueThemeCard.tsx:19,68` (`venueTheme.logoNoColours`, `logoUnsupportedType`, `logoTooLarge`)                             | "That logo has no usable colours…"                               | text-only | rare                                      |
| 7   | `pages/AvailabilityPage.tsx:575` (`availability.selection.pastDates`)                                                                             | "Past dates can't be selected."                                  | none      | low, transient notice                     |
| 8   | `pages/ReservationsPage.tsx:95` (`reservations.tableUnavailable`)                                                                                 | "Table unavailable" (label, not a refusal)                       | none      | low                                       |

**Passes (path offered):** `apiError.*` (retry / sign in / refresh / edit per `COPY_BEHAVIOUR`; `forbidden`
says who to ask), `availability.undo.errors.superseded` and `version-conflict`, `availability.seasonal.cantDelete*`
("Change those days first"), `availability.tonight.*` and `*.hostNote` (name the role), `availabilityHub.pause.*`,
`manageReservation.nightOf.errors.window`, `onboarding.floorPlan.locked`, `availability.preview.unavailable`
(has `unavailableHelp`), `timeline.autopilot.stale`, `menus.form.slugTaken` is **text-only** (same shape as #5, folded into that fix).

**Not refusals (left out):** `kpi.unavailable`, `waitlist.row.waitUnavailable`, `bookingWidget.waitlist.estimateUnavailable`
are data-absent labels, not a "no" to a user action.

**Findings worth fixing** are filed as child issues (see #10646). #6–#8 are not worth an issue now.

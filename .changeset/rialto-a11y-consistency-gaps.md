---
"@mattbutlerengineering/rialto": minor
---

Closes accessibility and consistency gaps found while documenting components (#11945): Button can announce its loading label in a live region (`announce`); IconButton can show a tooltip; Checkbox gets an error-text slot and a coarse-pointer touch floor, matched on Select and Tag; ConfirmDialog gets a pending state; an error Alert can no longer be dismissible; Banner gets a success variant and warns in dev when more than one is mounted; a bare Skeleton warns in dev when not wrapped in a SkeletonGroup; Badge can announce changes via a live region (`announce`) and EmptyState announces them.

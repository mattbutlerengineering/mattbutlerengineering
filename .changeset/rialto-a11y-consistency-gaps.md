---
"@mattbutlerengineering/rialto": patch
---

Closes accessibility and consistency gaps found while documenting components (#11945): Button announces its loading label in a live region; IconButton can show a tooltip; Checkbox gets an error-text slot and a coarse-pointer touch floor, matched on Select and Tag; ConfirmDialog gets a pending state; an error Alert can no longer be dismissible; Banner gets a success variant and warns in dev when more than one is mounted; a bare Skeleton warns in dev when not wrapped in a SkeletonGroup; Badge and EmptyState announce changes via a live region.

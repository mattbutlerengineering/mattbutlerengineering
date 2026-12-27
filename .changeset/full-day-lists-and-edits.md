---
"@mbe/hospitality": patch
---

Host Stand and other day views load every table and booking instead of the first ten, editing a booking's date moves it to that day, editing a booking on joined tables keeps the join, and closing several holidays closes all of them. Saving a booking sends only what changed, so a notes edit no longer ends the guest's earlier-time request, and a guest tag typed but not entered is saved.

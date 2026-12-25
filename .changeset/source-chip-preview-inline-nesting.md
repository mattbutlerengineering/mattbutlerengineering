---
"@mattbutlerengineering/rialto": patch
---

SourceChip's hover preview no longer renders `div`/`p`/`dl` inside the inline HoverCard panel. A SourceChip used inline in a `<p>` (chat citations) could hit invalid HTML nesting on hover; the preview now uses `span`s throughout, matching the layout via the existing CSS classes.

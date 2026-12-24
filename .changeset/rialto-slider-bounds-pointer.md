---
"@mattbutlerengineering/rialto": patch
---

Guard `Slider` against degenerate `min`/`max` ranges, out-of-range or non-finite values, non-positive steps, and step quantization overshoot; clear dragging state on `pointercancel` and `lostpointercapture`; and ignore keyboard events when `disabled`.

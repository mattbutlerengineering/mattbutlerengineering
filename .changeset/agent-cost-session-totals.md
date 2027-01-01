---
"@mbe/cli": patch
---

`mbe agent cost <id>` shows the session's cost, turns and tokens. The per-turn and tool sections are gone: they were always empty, because the agent service never returned those numbers.

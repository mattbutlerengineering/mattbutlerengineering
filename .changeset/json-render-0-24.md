---
"@mbe/agent-service": patch
"@mbe/gen": patch
"@mbe/hospitality": patch
"@mbe/rialto-catalog": patch
---

Generated UIs move to json-render 0.24. A component with an odd prop or action still degrades on its own instead of the whole generated UI being rejected (#14913).

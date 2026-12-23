---
"@mattbutlerengineering/rialto": patch
---

Add an accessible name (`search.label`, falling back to `search.placeholder` or the localized search label) to the `Navbar` search input, and add optional `current?: boolean` on `NavbarLink` to set `aria-current="page"` and active styling.

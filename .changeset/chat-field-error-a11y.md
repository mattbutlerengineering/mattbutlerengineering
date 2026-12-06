---
"@mattbutlerengineering/rialto": patch
---

Chat field errors now describe the control itself and are announced. "Not set", "Yes", "No" and date and time formatting follow the Rialto locale. `DatePicker` and `TimePicker` accept `error` and `hint`; `Checkbox` accepts `aria-describedby` and `aria-invalid`.

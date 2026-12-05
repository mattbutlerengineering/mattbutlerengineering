---
"@mattbutlerengineering/rialto": patch
---

The TimeSlots catalog description names the shape of its date line in words instead of giving a concrete date to imitate, and a guard test now fails if a ReservationList or TimeSlots description carries any concrete time or date example (format names such as HH:mm stay allowed).

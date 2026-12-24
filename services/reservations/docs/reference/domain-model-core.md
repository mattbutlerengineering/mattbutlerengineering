# Reservations Service Reference — Domain Model (Core)

Back to [docs/reference.md](../reference.md). See also [Operations entities](./domain-model-operations.md).

## Domain Model

### Entity Hierarchy

```
VenueGroup (1) ──────< Venue (many)
                     │
                     └────< Table (many)
                     │
                     └────< Reservation (many)
                     │
                     └────< Guest (many)
                     │
                     └────< ReservationHold (many)
                     │
                     └────< FloorPlan (many)
                     │
                     └────< WaitlistEntry (many)
```

### VenueGroup

Top-level organization (e.g., restaurant chain).

```typescript
interface VenueGroup {
  id: string;
  name: string;
  slug: string; // URL-friendly identifier
  settings: Record<string, unknown> | null; // JSON — structure not enforced at DB level
  createdAt: Date;
}
```

### Venue

Individual restaurant location. Also holds the deposit policy configuration.

```typescript
interface Venue {
  id: string;
  venueGroupId: string | null;
  name: string;
  slug: string;
  ianaTimezone: string;
  currencyCode: string; // default: "USD"
  operatingHours: Record<string, unknown> | null; // JSON — structure at app level
  settings: Record<string, unknown> | null; // JSON
  // Deposit policy
  depositEnabled: boolean; // default: false
  depositType: "flat" | "per_person" | null;
  depositAmountCents: number | null;
  freeCancellationHours: number | null;
  lateCancellationFeePercent: number | null;
  noShowFeePercent: number | null;
  createdAt: Date;
  updatedAt: Date;
}
```

### FloorPlan

Visual layout of a venue. One floor plan per venue is active at a time.

Deleting a plan that is not active removes it and its tables. A plan whose tables have any reservation or hold is archived instead (`archivedAt`, hidden from every read; its tables go inactive and are renamed `<name> (archived)` so the venue can reuse the names). The active plan, and a plan with an upcoming booking, answer 409. Table names are unique per venue, so a clone's tables are named `<name>-2`, `<name>-3`, ….

```typescript
interface FloorPlan {
  id: string;
  venueId: string;
  name: string;
  isActive: boolean; // default: false
  layoutJson: Record<string, unknown>; // editor canvas layout
  createdAt: Date;
  updatedAt: Date;
}
```

### Table

Physical table with status lifecycle.

```typescript
interface Table {
  id: string;
  venueId: string | null;
  name: string; // "Table 1", "Booth A"
  tableNumber: string | null;
  capacity: number; // Max covers
  minCovers: number;
  maxCovers: number | null;
  location: string | null;
  isActive: boolean;
  status: TableStatus;
  priority: number;
  floorPlanId: string | null;
  shapeMetadata: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

type TableStatus = "AVAILABLE" | "OCCUPIED" | "DIRTY" | "READY";
```

**Status Transitions:**

```
AVAILABLE ──(seat)──> OCCUPIED
OCCUPIED ──(complete)──> DIRTY
DIRTY ──(clean)──> READY
READY ──(reset)──> AVAILABLE
```

### Reservation

Booking with status lifecycle.

```typescript
interface Reservation {
  id: string;
  venueId: string | null;
  tableId: string;
  guestId: string | null;
  guestName: string | null;
  guestPhone: string | null;
  guestEmail: string | null;
  userId: string | null;
  date: Date; // Date-only (no time component)
  startTime: Date;
  endTime: Date;
  partySize: number;
  status: ReservationStatus;
  notes: string | null;
  occasion: Occasion | null;
  seatingPreference: SeatingPreference | null;
  cancellationReason: string | null;
  cancellationNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type ReservationStatus =
  | "PENDING" // Initial state — hold confirmed, not yet seated
  | "CONFIRMED" // Reservation confirmed (arriving)
  | "COMPLETED" // Dining finished
  | "CANCELLED" // Cancelled by guest or staff
  | "NO_SHOW"; // Guest didn't arrive

type Occasion = "birthday" | "anniversary" | "business" | "date_night" | "other" | "none";

type SeatingPreference = "booth" | "patio" | "bar" | "window" | "quiet" | "no_preference";
```

### Guest

Guest CRM entity. Full type is defined in `@mbe/types` (`packages/types/src/guest.ts`).

```typescript
interface Guest {
  id: string;
  venueId: string;
  email: string | null;
  phone: string | null;
  name: string;
  notes: string | null;
  visitCount: number;
  lifetimeSpend: string | null; // Decimal as string for precision
  lastVisit: string | null;
  tags: string[] | null;
  dietaryRestrictions: string[] | null; // e.g. ["gluten-free", "vegan", "nut-allergy"]
  communicationPreference: CommunicationPreference; // default: "both"
  staffNotes: StaffNote[]; // staff-only, never returned in public API responses
  createdAt: string;
  updatedAt: string;
}

type CommunicationPreference = "email_only" | "sms_only" | "both" | "transactional_only";

interface StaffNote {
  text: string;
  createdBy: string; // authenticated user id
  createdAt: string;
}
```

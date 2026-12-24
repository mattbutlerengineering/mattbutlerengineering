# Reservations Service Reference — API Routes (Core)

Back to [docs/reference.md](../reference.md). See also [Availability routes](./routes-availability.md) and [Payments & public widget routes](./routes-payments-public.md).

## API Routes

### Venues

| Method | Path                 | Description                       |
| ------ | -------------------- | --------------------------------- |
| GET    | `/api/v1/venues`     | List all venues for user's groups |
| GET    | `/api/v1/venues/:id` | Get venue details                 |
| POST   | `/api/v1/venues`     | Create venue (admin)              |
| PUT    | `/api/v1/venues/:id` | Update venue                      |

### Tables

| Method | Path                        | Description                     |
| ------ | --------------------------- | ------------------------------- |
| GET    | `/api/v1/tables`            | List tables for venue           |
| POST   | `/api/v1/tables`            | Create table                    |
| PATCH  | `/api/v1/tables/:id`        | Update table (position, status) |
| PUT    | `/api/v1/tables/:id/status` | Update table status             |
| DELETE | `/api/v1/tables/:id`        | Delete table                    |

### Floor Plans

| Method | Path                                         | Description                              |
| ------ | -------------------------------------------- | ---------------------------------------- |
| GET    | `/api/v1/floor-plans`                        | List floor plans (filterable by venueId) |
| GET    | `/api/v1/floor-plans/:id`                    | Get floor plan by ID                     |
| GET    | `/api/v1/floor-plans/venue/:venueId/active`  | Get active floor plan for venue          |
| POST   | `/api/v1/floor-plans`                        | Create floor plan                        |
| POST   | `/api/v1/floor-plans/:id/clone`              | Clone floor plan (copies all tables)     |
| POST   | `/api/v1/floor-plans/:id/activate`           | Set as active (deactivates others)       |
| PATCH  | `/api/v1/floor-plans/:id`                    | Update floor plan metadata               |
| DELETE | `/api/v1/floor-plans/:id`                    | Delete (or archive) floor plan           |
| POST   | `/api/v1/floor-plans/tables/positions`       | Bulk update table positions              |
| POST   | `/api/v1/floor-plans/tables/:tableId/assign` | Assign table to floor plan               |
| POST   | `/api/v1/floor-plans/tables/:tableId/remove` | Remove table from floor plan             |

### Reservations

| Method | Path                              | Description                                                                                   |
| ------ | --------------------------------- | --------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/reservations`            | List reservations (filterable)                                                                |
| GET    | `/api/v1/reservations/me`         | Get current user's reservations                                                               |
| GET    | `/api/v1/reservations/:id`        | Get reservation                                                                               |
| POST   | `/api/v1/reservations`            | Create reservation                                                                            |
| POST   | `/api/v1/reservations/walk-in`    | Create walk-in reservation                                                                    |
| PATCH  | `/api/v1/reservations/:id`        | Update reservation (staff/admin; the guest may only cancel via `status: CANCELLED`, else 403) |
| DELETE | `/api/v1/reservations/:id`        | Cancel reservation                                                                            |
| GET    | `/api/v1/reservations/:id/events` | List reservation event history (venue members; `limit` ≤ 200, `cursor`)                       |

### Holds (authenticated — staff)

All four require a JWT (#4487) and membership of the hold's venue (ADR-020):
`POST` checks the body's `venueId`, the `/:id` routes the hold's own
`venueId` (an unknown hold is a 403 for non-admins, so existence never leaks;
admins get 404). Anonymous guests use the `/public/v1` hold routes below,
which resolve the venue by slug instead of trusting a client-supplied
`venueId`.

| Method | Path                        | Description                                  |
| ------ | --------------------------- | -------------------------------------------- |
| POST   | `/api/v1/holds`             | Create reservation hold (venue default 10 m) |
| GET    | `/api/v1/holds/:id`         | Get hold status                              |
| DELETE | `/api/v1/holds/:id`         | Release hold (requires `x-session-id`)       |
| POST   | `/api/v1/holds/:id/confirm` | Confirm hold → reservation                   |

### Guests

| Method | Path                            | Description                                     |
| ------ | ------------------------------- | ----------------------------------------------- |
| GET    | `/api/v1/guests`                | List guests for venue                           |
| GET    | `/api/v1/guests/search`         | Search guests by name/email/phone/tags          |
| GET    | `/api/v1/guests/segments`       | Get guest segments (VIP, At Risk, Lapsed, etc.) |
| GET    | `/api/v1/guests/lapsing`        | On-demand lapse detection scan                  |
| GET    | `/api/v1/guests/:id`            | Get guest by ID                                 |
| POST   | `/api/v1/guests`                | Create guest (accepts `dietaryRestrictions`)    |
| POST   | `/api/v1/guests/find-or-create` | Identity resolution — find or create            |
| PATCH  | `/api/v1/guests/:id`            | Update guest (accepts `dietaryRestrictions`)    |
| POST   | `/api/v1/guests/:id/notes`      | Append staff note                               |
| POST   | `/api/v1/guests/:id/win-back`   | Send win-back message to lapsing guest          |
| DELETE | `/api/v1/guests/:id`            | Delete guest (fails if guest has reservations)  |

`dietaryRestrictions` is a `string[]` field accepted on create, update, and `find-or-create`. It is stored as JSON on the `Guest` model. Tests for dietary-restriction flows live in `src/routes/guests-dietary.test.ts`.

### Waitlist

| Method | Path                          | Description                    |
| ------ | ----------------------------- | ------------------------------ |
| POST   | `/api/v1/waitlist`            | Add guest to waitlist          |
| GET    | `/api/v1/waitlist`            | List waiting entries for venue |
| GET    | `/api/v1/waitlist/:id`        | Get single waitlist entry      |
| PUT    | `/api/v1/waitlist/:id/seat`   | Mark guest as seated           |
| PUT    | `/api/v1/waitlist/:id/cancel` | Cancel waitlist entry          |
| PUT    | `/api/v1/waitlist/:id/expire` | Mark entry as expired          |

### Events (SSE)

| Method | Path                    | Description                      |
| ------ | ----------------------- | -------------------------------- |
| GET    | `/api/v1/events/stream` | SSE stream for real-time updates |

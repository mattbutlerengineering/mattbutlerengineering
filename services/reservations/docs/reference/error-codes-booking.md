# Reservations Service Reference — Error Codes (Booking & Public Routes)

Back to [docs/reference.md](../reference.md). See also [Availability error codes & Problem Details](./error-codes-availability.md).

## Error Handling

### Error Codes

These tables list every value of the problem body's `code` member. Many error responses have no `code`; in particular a 404 for a missing venue or reservation carries one only on the routes named below. In the tables, `manage` means `/public/v1/reservations/manage`.

#### Manage-token routes

| Code                            | HTTP | Sent by                                                                                     | Description                                                            |
| ------------------------------- | ---- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `RESERVATION_NOT_FOUND`         | 404  | `GET`, `PATCH`, `DELETE` manage; `POST` manage`/rebook`, `/signal`; `GET`, `POST` `/invite` | The token's reservation (or, for `/signal`, its venue) cannot be found |
| `RESERVATION_ALREADY_CANCELLED` | 409  | `PATCH`, `DELETE` manage                                                                    | The reservation is cancelled                                           |
| `RESERVATION_ALREADY_COMPLETED` | 409  | `PATCH`, `DELETE` manage                                                                    | The reservation is completed                                           |
| `RESERVATION_OVER`              | 409  | `PATCH`, `DELETE` manage                                                                    | The booking's end time has passed                                      |
| `STATUS_CHANGE_NOT_ALLOWED`     | 400  | `PATCH` manage                                                                              | The body carries `status`                                              |
| `NO_CHANGES_PROVIDED`           | 400  | `PATCH` manage                                                                              | No field to change and no hold                                         |
| `HOLD_REQUIRED`                 | 400  | `PATCH` manage                                                                              | A date, time or party-size change came without a hold and session      |
| `HOLD_NOT_FOUND`                | 404  | `PATCH` manage                                                                              | No such hold for the reservation's venue                               |
| `HOLD_SESSION_MISMATCH`         | 403  | `PATCH` manage                                                                              | `x-session-id` does not own the hold                                   |
| `HOLD_EXPIRED`                  | 410  | `PATCH` manage                                                                              | Hold expired before the booking change applied it                      |
| `SLOT_UNAVAILABLE`              | 409  | `PATCH` manage                                                                              | The held slot was taken                                                |
| `PARTY_SIZE_DEPOSIT_HELD`       | 409  | `PATCH` manage; `PATCH /api/v1/reservations/:id`                                            | Party-size change with a per-person deposit pending or held            |
| `DEPOSIT_WOULD_EXPIRE`          | 409  | `PATCH` manage                                                                              | Later date than the deposit card hold would last to                    |
| `MODIFICATION_CUTOFF`           | 422  | `PATCH` manage                                                                              | Too close to the reservation time for an online change                 |
| `PARTY_SIZE_CHANGE_TOO_LARGE`   | 422  | `PATCH` manage                                                                              | Party-size change over the venue's online limit                        |
| `BOOKING_WINDOW_VIOLATION`      | 422  | `PATCH` manage                                                                              | The new start is outside the venue's booking window                    |
| `RESERVATION_UPDATE_FAILED`     | 500  | `PATCH` manage                                                                              | A `specialRequests`-only edit could not be saved                       |
| `ALREADY_REBOOKED`              | 409  | `POST` manage`/rebook`                                                                      | The cancelled booking was already rebooked                             |

#### Public booking, unsubscribe and tables

| Code                      | HTTP | Sent by                                           | Description                                                       |
| ------------------------- | ---- | ------------------------------------------------- | ----------------------------------------------------------------- |
| `SESSION_REQUIRED`        | 401  | `POST /public/v1/venues/:slug/reservations`       | No `x-session-id` header                                          |
| `VENUE_NOT_FOUND`         | 404  | `POST /public/v1/venues/:slug/reservations`       | No venue with that slug                                           |
| `NOT_FOUND`               | 404  | `POST /public/v1/venues/:slug/reservations`       | No such hold, or the session does not own it                      |
| `CONFLICT`                | 409  | `POST /public/v1/venues/:slug/reservations`       | The held slot was taken                                           |
| `MEMBER_REQUIRED`         | 409  | `POST /public/v1/venues/:slug/reservations`       | The hold is in the member window, which this route cannot confirm |
| `EXPIRED`                 | 410  | `POST /public/v1/venues/:slug/reservations`       | Hold expired                                                      |
| `MISSING_TOKEN`           | 400  | `GET /public/v1/guests/unsubscribe`               | No `token` query parameter                                        |
| `INVALID_TOKEN`           | 400  | `GET /public/v1/guests/unsubscribe`               | The unsubscribe token does not verify                             |
| `GUEST_NOT_FOUND`         | 404  | `GET /public/v1/guests/unsubscribe`               | The token's guest no longer exists                                |
| `TABLE_COVERS_INVALID`    | 400  | `POST /api/v1/tables`, `PATCH /api/v1/tables/:id` | `minCovers` exceeds the table's maximum covers                    |
| `TABLE_CONCURRENT_UPDATE` | 409  | `PATCH /api/v1/tables/:id`                        | Another request changed the table during a covers update          |

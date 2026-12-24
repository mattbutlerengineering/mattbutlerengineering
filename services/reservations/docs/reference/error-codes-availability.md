# Reservations Service Reference — Error Codes (Availability & Problem Details)

Back to [docs/reference.md](../reference.md). See also [Booking & public route error codes](./error-codes-booking.md).

## Error Codes (Availability & Problem Details)

#### Availability gate

Sent by the routes that judge a slot: `POST /api/v1/reservations`, `PATCH /api/v1/reservations/:id`, `POST /api/v1/holds`, `POST /api/v1/holds/:id/confirm`, `POST /public/v1/venues/:slug/holds`, `…/holds/:holdId/confirm`, `POST /public/v1/venues/:slug/reservations`, `PATCH` manage and `POST` manage`/rebook`.

| Code                   | HTTP | Extension members | Description                                          |
| ---------------------- | ---- | ----------------- | ---------------------------------------------------- |
| `outside-availability` | 422  | `reason`          | The venue's availability refuses the slot            |
| `soft-limit`           | 422  | `limits`          | The slot is over a limit that staff may override     |
| `date-mismatch`        | 422  | `serviceDate`     | The `date` is not the service day that owns the time |

#### Availability config, closures and Tonight

Paths are under `/api/v1/venues/:id`.

| Code                     | HTTP | Sent by                                                                                                                                                | Description                                     |
| ------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `version-conflict`       | 409  | `PUT /availability/config`; `POST /closures`, `/closures/batch`, `/tonight`; `DELETE /closures/:ruleId`; `POST /availability/changes/:changeId/revert` | Availability changed since it was loaded        |
| `invalid-config`         | 422  | the `version-conflict` routes; `POST /availability/preview`, `/closures/impact`                                                                        | The draft is not valid; `issues` says why       |
| `stranded-bookings`      | 409  | `PUT /availability/config`; `POST /availability/changes/:changeId/revert`                                                                              | Existing bookings would be left without service |
| `closure-exists`         | 409  | `POST /closures`, `/closures/batch`, `/tonight`                                                                                                        | That rule id was already saved                  |
| `idempotency-key-reused` | 409  | `POST /closures`, `/closures/batch`                                                                                                                    | The key belongs to a different closure          |
| `decision-required`      | 422  | `POST /closures`, `/closures/batch`, `/tonight`                                                                                                        | An affected group has no decision               |
| `invalid-decision`       | 422  | `POST /closures`, `/closures/batch`, `/tonight`                                                                                                        | A decision cannot be applied to its group       |
| `move-unavailable`       | 422  | `POST /closures`, `/closures/batch`, `/tonight`                                                                                                        | A booking has no open time to move to           |
| `preview-timeout`        | 503  | `POST /availability/preview`                                                                                                                           | The preview took too long                       |
| `guests-notified`        | 409  | `POST /availability/changes/:changeId/revert`                                                                                                          | The change told guests, so it cannot be undone  |
| `already-reverted`       | 409  | `POST /availability/changes/:changeId/revert`                                                                                                          | The change was already undone                   |
| `superseded`             | 409  | `POST /availability/changes/:changeId/revert`                                                                                                          | A newer change exists                           |
| `not-revertable`         | 409  | `POST /availability/changes/:changeId/revert`                                                                                                          | This kind of change cannot be undone            |

The entries in `issues` carry their own `code` values, which are not listed here.

#### Problem `type` URIs

A few refusals are identified by `type` instead of `code`:

| `type`                                       | HTTP | Sent by                             |
| -------------------------------------------- | ---- | ----------------------------------- |
| `urn:mbe:problem:venue-cap-reached`          | 403  | `POST /api/v1/venues`               |
| `urn:mbe:problem:waitlist-entry-not-waiting` | 409  | `POST /api/v1/reservations/walk-in` |
| `urn:mbe:problem:token-read-only`            | 403  | Personal access token requests      |
| `urn:mbe:problem:confirm-replayed`           | 409  | Personal access token writes        |
| `urn:mbe:problem:audit-unavailable`          | 503  | Personal access token writes        |

The public booking rate limit answers 429 with `type: "https://httpproblems.com/http-status/429"` and a `retryAfter` member.

#### Notes

A hold lasts 10 minutes unless the venue's `holdDurationMinutes` setting says otherwise; staff `POST /api/v1/holds` can override it per request. Only the manage-token change route names an expired hold `HOLD_EXPIRED`: `POST /public/v1/venues/:slug/reservations` answers 410 with `code: "EXPIRED"`, and the two `…/confirm` routes answer 410 with no `code` member.

A party that does not fit the table named by the caller, or already assigned to the reservation being edited (over its ceiling or under its minimum), gets a 422 with no `code` member; `PARTY_DOES_NOT_FIT` is internal to `assertBookable` and is not sent on the wire. When no table is named, hold creation picks only from tables the party fits (`findBestTable`).

### Standard Error Response

```typescript
// RFC 7807 Problem Details (ADR-008) — the single error shape on the wire.
interface ProblemDetails {
  type: string; // URI identifying the error type (default: "about:blank")
  title: string; // Short human-readable summary (e.g. "Conflict")
  status: number; // HTTP status code
  detail: string; // Human-readable explanation for this occurrence
  instance?: string; // URI identifying this specific occurrence
}
```

Domain-specific context (`code`, `serviceDate`, `issues` and so on) is carried
as RFC 7807 extension members (Section 3.2) alongside the standard fields. The
shared error handler adds two of its own: `details.validation` on a request
schema failure and `prismaCode` on a database error. For example, `PATCH
/public/v1/reservations/manage` when the held slot was taken:

```json
{
  "type": "about:blank",
  "title": "Slot Unavailable",
  "status": 409,
  "detail": "Time slot is no longer available",
  "code": "SLOT_UNAVAILABLE"
}
```

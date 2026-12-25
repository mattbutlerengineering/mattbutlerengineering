# Reservations Service Reference — Testing, Backfill & Environment

Back to [docs/reference.md](../reference.md).

## Testing Patterns

### Mocking Database

```typescript
vi.mock("../services/database.js", () => ({
  prisma: {
    venue: { findMany: vi.fn(), findUnique: vi.fn() },
    table: { findMany: vi.fn(), update: vi.fn() },
    reservation: { findMany: vi.fn(), create: vi.fn() },
  },
}));
```

### SSE Event Testing

```typescript
it("broadcasts reservation:created event", async () => {
  const app = await buildApp({ logger: false });
  await app.ready();

  // Track SSE broadcasts
  const broadcasts: unknown[] = [];
  app.reservationEvents.on("reservation:created", (data) => {
    broadcasts.push(data);
  });

  // Create reservation
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/reservations",
    headers: { authorization: `Bearer ${token}` },
    payload: validReservationPayload,
  });

  expect(response.statusCode).toBe(201);
  expect(broadcasts).toHaveLength(1);
  expect(broadcasts[0]).toMatchObject({
    type: "reservation:created",
    data: expect.objectContaining({ id: expect.any(String) }),
  });
});
```

## Environment Variables

| Variable                   | Required   | Description                                                                   |
| -------------------------- | ---------- | ----------------------------------------------------------------------------- |
| `PORT`                     | No         | Service port (default: 3004)                                                  |
| `LOG_LEVEL`                | No         | Logging level (default: info)                                                 |
| `CORS_ORIGINS`             | No         | Comma-separated allowed origins                                               |
| `AUTH_AUTHORITY`           | Yes (prod) | Auth0 domain                                                                  |
| `AUTH_AUDIENCE`            | Yes (prod) | Auth0 API identifier                                                          |
| `DATABASE_URL`             | Yes        | Postgres connection                                                           |
| `MANAGE_TOKEN_SECRET`      | Yes (prod) | HMAC secret for self-service manage/cancel tokens                             |
| `RESEND_API_KEY`           | No         | Resend API key — enables email notifications when set                         |
| `EMAIL_FROM`               | No         | From address for emails (default: reservations@m...com)                       |
| `EAT_SHEET_EMAIL_FROM`     | No         | From address for eat-sheet.com bookings (default: reservations@eat-sheet.com) |
| `MANAGE_BASE_URL`          | No         | Base URL for manage/cancel links in emails                                    |
| `SENTRY_DSN`               | No         | Sentry DSN for error tracking                                                 |
| `STRIPE_SECRET_KEY`        | Yes (prod) | Stripe secret key — required when deposits are enabled                        |
| `STRIPE_WEBHOOK_SECRET`    | Yes (prod) | Stripe webhook signing secret for HMAC verification                           |
| `UNSUBSCRIBE_TOKEN_SECRET` | Yes (prod) | HMAC secret for post-visit-email unsubscribe tokens                           |

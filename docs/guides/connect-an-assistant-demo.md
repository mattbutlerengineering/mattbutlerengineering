# Demo: "How's tonight?" across two venues

A recorded run of the read-only MCP server described in [Connect an AI assistant to your venue](./connect-an-assistant.md). Refs #9488 and #10407.

It was run on 2026-11-29 as the E2E test user through the `mcp-two-venue-demo.yml` workflow (run 46213442896). The token was read-only and was revoked after the run. The venues, tables and guests are seeded demo data, and the guest names are invented.

One account belongs to two venues, Demo Venue A and Demo Venue B. For each venue the assistant was asked "How's tonight?" and called the read-only `list_today_reservations` tool. Each venue answered with its own three reservations.

## Demo Venue A

Question: "How's tonight?" Tool: `list_today_reservations`

| Time  | Party | Guest      | Status  |
| ----- | ----- | ---------- | ------- |
| 18:00 | 2     | Avery Park | PENDING |
| 19:00 | 4     | Jordan Lee | PENDING |
| 20:00 | 3     | Sam Rivera | PENDING |

## Demo Venue B

Question: "How's tonight?" Tool: `list_today_reservations`

| Time  | Party | Guest      | Status  |
| ----- | ----- | ---------- | ------- |
| 18:00 | 2     | Avery Park | PENDING |
| 19:00 | 4     | Jordan Lee | PENDING |
| 20:00 | 3     | Sam Rivera | PENDING |

## What this shows

- One token reached every venue the account belongs to, and each answer came from that venue's own book.
- Nothing was written. The token had no write scope.

The same data, trimmed, is in [connect-an-assistant-demo.json](./connect-an-assistant-demo.json). Internal ids, the user id, venue and table ids and timestamps were removed from the raw transcript before it was committed.

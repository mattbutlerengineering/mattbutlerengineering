# Prisma and Postgres practices audit — December 2026

Evaluation for #12079 (split of #12028 steps 1-2, tracker #12009). It audits how the three Prisma schemas, their migrations and the service code that queries them behave today, checks the options against primary sources, and ranks the gaps by what a guest or venue would feel. It changes no code, config, migration or ADR.

Out of scope, so not repeated here: the `migration-reviewer` subagent (`.claude/agents/migration-reviewer.md`, semantic review of destructive operations, NOT NULL additions, index churn and cascades), `scripts/check-destructive-migrations.js` (DROP/TRUNCATE/DELETE patterns), and `scripts/prisma-enum-drift.mjs`. The table below counts the same shapes those tools look at only where the issue asked for a number, and says so.

Method: `origin/main` at `94a6f10fa`, read 2026-12-13. Every number has the command that produced it. Counts that need more than a one-line `grep` come from one read-only script, reproduced in [Appendix: audit script](#appendix-audit-script); save it as `/tmp/prisma-audit.mjs` and run it from the repo root. Web sources were fetched on the same day (HTTP 200) and each claim checked against the fetched text. A claim I could not check is marked **not verified**.

## Versions and shape

| Item                                                 | Value                                              | Command                                                                                                                                            |
| ---------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prisma CLI and client (declared, all three services) | `^7.10.1`                                          | `grep -n '"prisma"\|"@prisma/client"' services/users/package.json services/reservations/package.json services/agent/package.json`                  |
| Prisma CLI and client (installed)                    | `7.10.1` in all three                              | `node -e 'for (const s of ["users","reservations","agent"]) console.log(s, require("./services/"+s+"/node_modules/prisma/package.json").version)'` |
| Preview features in use                              | 1 (`partialIndexes`, reservations only)            | `grep -n previewFeatures services/*/prisma/schema.prisma`                                                                                          |
| Models: users, reservations, agent (43 total)        | 1, 34, 8                                           | `grep -c '^model ' services/users/prisma/schema.prisma services/reservations/prisma/schema.prisma services/agent/prisma/schema.prisma`             |
| Migrations: users, reservations, agent (77 total)    | 2, 65, 10                                          | `find services/<svc>/prisma/migrations -name migration.sql \| wc -l` for each service                                                              |
| `infrastructure/migrate` runs migrations as          | `prisma migrate deploy` per service, one file each | `cat infrastructure/migrate/migrate.sh` (16 lines; the script has no lint, lock-timeout or dry-run step; the Dockerfile inlines it, not read)      |
| Migrations that set a `lock_timeout`                 | 5 (all reservations)                               | `grep -rl lock_timeout services --include=migration.sql \| wc -l`                                                                                  |
| `*.integration.test.ts` files (run against Postgres) | 27                                                 | `find services -name '*.integration.test.ts' -not -path '*/node_modules/*' \| wc -l`                                                               |

## Audit table

All numbers below are from `node /tmp/prisma-audit.mjs` unless a different command is shown. The script reads `schema.prisma`, every `migration.sql` (comments stripped) and every non-test `.ts` file under `services/*/src` (excluding `__tests__`, `src/test/` and `*.fixtures*.ts`). It is a text scan, not a type-aware one; the limits are in each row.

| Measure                                                                   | users | reservations | agent | Total | Command and limit                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------- | ----- | ------------ | ----- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Foreign-key columns with no index whose first column is that FK           | 0     | 3            | 0     | 3     | `node /tmp/prisma-audit.mjs` key `fkNoIndex`; names via `--detail`. Schema-only: an index added by hand in migration SQL but absent from `schema.prisma` is not seen.                                                                                                                                     |
| Models with a `venueId` field and no index or unique led by `venueId`     | 0     | 3            | 1     | 4     | key `noVenueIdx`; names via `--detail`. `ChatConversation` is led by `userId, venueId, updatedAt` (its reads name both), so it is a style hit, not a gap.                                                                                                                                                 |
| Models with no `venueId` field at all (informational)                     | 1     | 4            | 7     | 12    | key `noVenueField`. Mostly join or per-user tables (`User`, `StoredSpec`, `Session`); not judged here.                                                                                                                                                                                                    |
| `$transaction` call sites (non-test)                                      |       |              |       | 16    | key `counts.transaction`. Call sites only (`.$transaction(`); type declarations and comments do not match.                                                                                                                                                                                                |
| `$queryRaw` call sites                                                    |       |              |       | 23    | key `counts.queryRaw` (tagged template or call).                                                                                                                                                                                                                                                          |
| `$executeRaw` call sites                                                  |       |              |       | 20    | key `counts.executeRaw`.                                                                                                                                                                                                                                                                                  |
| `$queryRawUnsafe` call sites                                              |       |              |       | 0     | key `counts.queryRawUnsafe`.                                                                                                                                                                                                                                                                              |
| `$executeRawUnsafe` call sites                                            |       |              |       | 1     | key `counts.executeRawUnsafe`; `grep -rn '\.\$executeRawUnsafe(' services --include='*.ts' --exclude='*.test.ts' --exclude-dir=node_modules --exclude-dir=generated` shows the one call (`services/reservations/src/services/assume-app-role.ts`) takes a constant role name checked against `^[a-z_]+$`. |
| `findMany` call sites                                                     |       |              |       | 113   | key `counts.findMany`.                                                                                                                                                                                                                                                                                    |
| `findMany` with no `take` and no `...paginate(` spread                    |       |              |       | 93    | key `counts.findManyNoTake`. Does not read the `where`, so a read scoped to one day or one id still counts; the per-model split below is the useful cut.                                                                                                                                                  |
| `findMany` inside a `for`, `while`, `.map`, `.forEach` or `.flatMap` body |       |              |       | 3     | key `counts.findManyInLoop` (N+1 candidates; `counts.readsInLoop` is 9 counting `findFirst` and `findUnique` too). Brace-less loops are skipped; sites are in `closure-given-back.ts`, `closure-reopen-date.ts` and `reservation.ts` (`listByUserId`).                                                    |
| Migrations that `ADD COLUMN ... NOT NULL` with no `DEFAULT`               | 0     | 0            | 0     | 0     | key `notNull`, cross-checked with `grep -rhiE 'ADD COLUMN.*NOT NULL' services --include=migration.sql \| wc -l` (20 lines) and the same grep piped to `grep -vci default` (0: every one carries a `DEFAULT`). `migration-reviewer` still reviews this per PR; the count is history.                       |
| `CREATE [UNIQUE] INDEX` statements without `CONCURRENTLY`                 | 1     | 87           | 12    | 100   | key `idxNoConc` (statements, not migrations). `grep -rhiE '^[^-]*CONCURRENTLY' services --include=migration.sql` prints nothing: no migration uses it.                                                                                                                                                    |
| ...of those, on a table that existed before that migration                | 0     | 11           | 1     | 12    | key `idxNoConcOldTable`, names via `--detail`. Same test Squawk uses: it ignores indexes on tables created in the same file ([require-concurrent-index-creation](https://squawkhq.com/docs/require-concurrent-index-creation)).                                                                           |

Unbounded `findMany` by model (`node /tmp/prisma-audit.mjs --models`, top rows): `table` 22, `reservation` 18, `closureOutcome` 9, `reservationHold` 5, `floorPlanSection` 5, `waitlistEntry` 4, then 3 or fewer each for 19 other models (`guest` 2, `reservationEvent` 2).

Notes on the table:

- `...paginate({ page, limit })` appears in 9 `findMany` calls (`guest.ts` 2, `venue.ts`, `table.ts`, `floor-plan.ts` 2, `reservation.ts`, `user.ts`, `session.ts`; `grep -rn '\.\.\.paginate(' services --include='*.ts' --exclude='*.test.ts' --exclude-dir=node_modules --exclude-dir=generated`). The script treats that spread as a `take`; without that rule the unbounded count would be 102.
- Loop sites: the first two iterate over a closure's pieces or parts (`closure-given-back.ts`, `closure-reopen-date.ts`); `listByUserId` fans out one read per venue a diner has booked at. None is unbounded in the way a per-guest-row loop would be, so N+1 ranks low below.
- Raw SQL: every `$queryRaw` and `$executeRaw` call site is a tagged template or passes a `Prisma.sql` value (`tableAdvisoryLockSql` is `` Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${tableId})::bigint)` ``), so values are bound as parameters. I found no string-built query. I did not classify the 43 sites by purpose.
- The migrate image only runs `prisma migrate deploy` (`infrastructure/migrate/migrate.sh`). Nothing lints migration SQL before it runs; the only SQL-level guard is `check-destructive-migrations.js` for DROP/TRUNCATE/DELETE.

## What the numbers mean for guests and venues

- **Index builds hold a write lock on `reservations`, `guests` and `tables` while a deploy runs.** Postgres says a standard index build "locks out writes (but not reads) on the table until it's done" ([CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html)). 12 index builds so far were on a table created by an earlier migration; 7 of them are on `reservations`, `guests` or `tables`. While one runs, a booking or a host's seat-and-status change waits. Today the tables are small, so the wait is short; the exposure grows with every venue. The repo knows this: `20261214000000_add_reservation_event_id/migration.sql` says in its header that it uses a plain `CREATE INDEX` because "`prisma migrate deploy` runs a file as one multi-statement batch, where CONCURRENTLY is rejected inside the implicit transaction block", and bounds the wait with `SET lock_timeout = '5s'` instead. The first half of that claim matches Postgres ("a regular CREATE INDEX command can be performed within a transaction block, but CREATE INDEX CONCURRENTLY cannot"). That `migrate deploy` batches a file into one transaction is the repo's own statement; I did not find it in the Prisma docs I fetched, so it is **not verified** from a Prisma source. Only 5 of 77 migrations set a `lock_timeout`.
- **93 `findMany` calls have no `take`.** Most read per-venue configuration (`table`, `floorPlanSection`, `dateRule`, schedules) that stays small. The 18 on `reservation`, 2 on `reservationEvent` and 2 on `guest` are different: a venue's booking history only grows, and these are the reads behind the host stand and the availability snapshot. I did not read each `where`: a read bounded by one date is fine, one bounded by venue alone is not. That judgement is exactly what an allowlist with a reason per site would record.
- **3 foreign keys have no index** (`ReservationInvite.venueId`, `ReservationRsvp.venueId`, `GuestMembership.guestId`). All three cascade on delete, so a venue or guest delete scans the child table. The lookups guests actually make (an invite by reservation, an RSVP by invite) are indexed (`@@index([reservationId])`, `@@index([inviteId])`), so the felt impact today is a slower delete, not a slower page.
- **N+1 candidates (3) and raw SQL (43 call sites, 1 unsafe form with a constant)** are not guest-visible at current sizes and show no unsafe pattern.

## Ranked gaps

| Rank | Gap                                                                                                              | Felt by                                                        | Evidence                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| 1    | Migration SQL is never linted: index builds and ALTERs on live tables, with a lock timeout in 5 of 77 migrations | Guests booking and hosts seating during a deploy (writes wait) | 12 old-table index builds, 0 `CONCURRENTLY`, 5 `lock_timeout` |
| 2    | Unbounded `findMany` on high-growth tables (`reservation` 18, `reservationEvent` 2, `guest` 2)                   | Host stand and availability latency as a venue's history grows | 93 total without `take`; 22 on the three tables               |
| 3    | Foreign keys with no index (3)                                                                                   | Venue or guest deletion time; no guest-facing read             | 3, listed above                                               |
| 4    | No query-count test, so N+1 candidates (3) are reviewed by eye                                                   | Latency, only if a loop grows                                  | 3 `findMany` in loops                                         |
| 5    | `NOT NULL` without default (0), raw SQL (43 safe call sites, 1 constant unsafe)                                  | Nothing today                                                  | 0 / parameterized                                             |

**First two to enforce (they feed the next issues):**

1. **Migration SQL lint in CI with Squawk**, configured for Prisma's one-transaction-per-file reality: exclude `require-concurrent-index-creation` (it would fail every Prisma-style index on a live table, because the repo says `CONCURRENTLY` cannot run there), and require a lock timeout on files that touch a table created in an earlier migration (`require-lock-timeout` is in Squawk's rule list). Existing migrations stay out of scope by linting only files added since `origin/main`, the way `check-destructive-migrations.js` selects them.
2. **A `take` rule for `findMany`**: a small script (about 40 lines, the `findMany` branch of the appendix is the starting point) that fails a new unbounded `findMany` unless the call carries `take`, spreads `paginate(`, or sits in an allowlist with a reason, in the style of the `reservation-event-coverage.test.ts` allowlist (`services/reservations/CLAUDE.md`). Seed the allowlist with the 93 existing sites by reason (`venue-scoped config`, `bounded by date`, ...) and burn down the `reservation`, `reservationEvent` and `guest` ones first.

The index-coverage check (rank 3) is cheap to add next to rule 2 because the same appendix script already finds the 3 gaps; it is third only because no guest-facing read is slow today.

## Research

### Chosen: Squawk for migration SQL, small custom scripts for what only the repo can see

| Concern                                              | Chosen                                                                                                | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Migration SQL safety (locks, index builds, timeouts) | Squawk (`squawk-cli`)                                                                                 | A SQL parser with a maintained rule list, including `require-concurrent-index-creation`, `ban-concurrent-index-creation-in-transaction`, `require-lock-timeout`, `require-statement-timeout` and `adding-not-nullable-field` ([rules](https://squawkhq.com/docs/rules)). It can disable rules per run (`--exclude`), per statement (`-- squawk-ignore <rule>`) and per file (`--exclude-path`), and lints several files in one call ([CLI](https://squawkhq.com/docs/cli)). npm metadata: `squawk-cli` 2.75.0, license `(Apache-2.0 OR MIT)` ([registry](https://registry.npmjs.org/squawk-cli/latest)).                                                                 |
| Unbounded `findMany`, `findMany` in loops            | Custom script with an allowlist                                                                       | Squawk reads SQL only; neither it nor any SQL tool sees `take` in TypeScript. The appendix shows the scan is short, and the repo already enforces a similar rule with an allowlist (`reservation-event-coverage.test.ts`, and `UNSCOPED_ROUTES` with a reason in `venue-scope-coverage.test.ts`; both described in `services/reservations/CLAUDE.md`).                                                                                                                                                                                                                                                                                                                   |
| Index coverage (FK and `venueId`)                    | Custom schema parse first; catalog query against a migrated database as the later step                | The schema parse needs no database and runs in the normal test job; it is the first block of the appendix script. A catalog query against the real migrated database also sees indexes created in raw SQL, and the repo already has 27 `*.integration.test.ts` files that run against Postgres to host it (the RLS ones are documented as real-database proofs in `services/reservations/CLAUDE.md`; I did not check the other files), but I fetched no source for the exact query, so that design is **not verified**.                                                                                                                                                  |
| Query-count test helper                              | Prisma `log: [{ emit: "event", level: "query" }]` with `$on("query", ...)`, in integration tests only | The logging page shows event-based logging with `$on("query", e => ...)` exposing `e.query`, `e.params` and `e.duration` ([Prisma logging](https://www.prisma.io/docs/orm/prisma-client/observability-and-logging/logging)). It counts SQL statements, which is what costs round trips. The repo's venue-scoped client opens a transaction and runs `SET LOCAL ROLE` and `set_config` around each model call (`services/reservations/CLAUDE.md`), so a helper must count only statements that are not those two. That the page's example works unchanged on Prisma 7 with `@prisma/adapter-pg` is **not verified**; a spike in the first helper issue should confirm it. |

### Rejected options

| Option                                                                                                           | Reason rejected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Custom script for migration SQL instead of Squawk                                                                | Re-implements a SQL parser with regexes; my own scan of `CREATE INDEX` and `ADD COLUMN` already needs statement splitting and a same-file-table exception that Squawk documents and maintains ("This rule ignores indexes added to tables created in the same transaction", [rule page](https://squawkhq.com/docs/require-concurrent-index-creation)). Fine for counting history, poor for gating.                                                                                                                                                                                |
| Squawk with every default rule on                                                                                | `require-concurrent-index-creation` contradicts the repo's stated Prisma behaviour (see above) and would fail on every index added to an existing table, training people to add ignore comments. `adding-not-nullable-field` no longer covers adding a NOT NULL column (its page now points to `adding-required-field`), so it adds nothing for the 0-count pattern. Squawk's own `--exclude` flag exists for this ([CLI](https://squawkhq.com/docs/cli)).                                                                                                                        |
| Squawk `require-concurrent-index-creation` plus hand-split migrations (one `CREATE INDEX CONCURRENTLY` per file) | Postgres forbids `CONCURRENTLY` in a transaction block ([CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html)); whether `migrate deploy` would run a single-statement file outside one is **not verified**, and the repo's own note says it does not. Revisit only after a spike proves a single-statement file works under `prisma migrate deploy` on Prisma 7.                                                                                                                                                                                           |
| `prisma-lint` for schema rules                                                                                   | Registry metadata only: `prisma-lint` 0.13.1, MIT, "A linter for Prisma schema files" ([registry](https://registry.npmjs.org/prisma-lint/latest)). I did not fetch its rule list, so whether it has a foreign-key-index rule is **not verified**. Adds a dependency for a check the 30-line parser already does; revisit if the schema rules grow past index coverage.                                                                                                                                                                                                            |
| Prisma preview features as the fix (`relationJoins`)                                                             | Listed as a Preview feature since 5.7.0 ([preview features](https://www.prisma.io/docs/orm/reference/preview-features/client-preview-features)). It changes how relations are loaded; it does not stop an unbounded read or a missing index, and a Preview flag on the booking path is more risk than the 3 loop sites justify. The repo already runs one preview (`partialIndexes`, listed as released into preview in 7.4.0 on the same page) and should not add more for a lint goal.                                                                                          |
| Prisma client extension (`$extends` `query.$allOperations`) that forces `take`                                   | The extensions page shows `$allOperations` and an example that sets `take: 100` on every call ([query extensions](https://www.prisma.io/docs/orm/prisma-client/client-extensions/query)). That silently truncates lists at runtime (a host seeing 100 of 130 reservations is worse than a slow page) and changes behaviour for all 113 calls at once. Acceptable as a development-only warning later, not as the enforcement. Also usable as an operation counter, but it counts Prisma calls, not SQL statements, so it undercounts the venue-scoped wrapper's extra statements. |
| `pg_stat_statements` as the query-count source                                                                   | The module "must be loaded by adding pg_stat_statements to shared_preload_libraries", so "a server restart is needed to add or remove the module" ([docs](https://www.postgresql.org/docs/current/pgstatstatements.html)). Right for production observation, wrong for a per-test count. Whether the DigitalOcean managed database allows it is **not verified**.                                                                                                                                                                                                                 |
| Enforcing via `migration-reviewer`                                                                               | It is an LLM review run per PR ("Pattern-matching already runs via scripts/check-destructive-migrations.js; this subagent adds the semantic layer"). Counting statements deterministically in CI is a different job; keep both.                                                                                                                                                                                                                                                                                                                                                   |

## Not covered

- Query plans and real table sizes. I measured code and schema, not a database; no `EXPLAIN`, no row counts. Rank 2 should be confirmed against production row counts by the Owner before the allowlist is seeded.
- The `agent` service's `Session`/`SessionEvent` tables, which are read-only now that sessions are not run there (`services/agent/CLAUDE.md`), are counted but not ranked.
- Row-level security and tenant scoping are covered by ADR-026 and the RLS tests and are not part of this audit.

## Appendix: audit script

Save as `/tmp/prisma-audit.mjs` and run from the repo root. No dependencies, read-only. Flags: none (summary JSON), `--detail` (names behind each count), `--models` (unbounded `findMany` by Prisma model).

```js
// Prisma/Postgres audit counters for docs/evaluations/2026-12-13-prisma-postgres-practices.md.
// Run from the repo root: node /tmp/prisma-audit.mjs   (read-only, no dependencies).
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

const SERVICES = ["users", "reservations", "agent"];
const read = (p) => readFileSync(p, "utf8");

function parseModels(schema) {
  const models = [];
  const re = /^model (\w+) \{([\s\S]*?)^\}/gm;
  for (const m of schema.matchAll(re)) {
    const lines = m[2]
      .split("\n")
      .map((l) => l.replace(/\/\/.*$/, "").trim())
      .filter(Boolean);
    const fields = [];
    const indexes = []; // each: array of column names, in order
    const fks = []; // each: array of scalar field names
    for (const l of lines) {
      if (l.startsWith("@@index") || l.startsWith("@@unique") || l.startsWith("@@id")) {
        const cols = l.match(/\[([^\]]*)\]/);
        if (cols) indexes.push(cols[1].split(",").map((s) => s.trim().replace(/\(.*$/, "")));
        continue;
      }
      if (l.startsWith("@@")) continue;
      const f = l.match(/^(\w+)\s+\S+/);
      if (!f) continue;
      fields.push(f[1]);
      if (/@id\b/.test(l) || /@unique\b/.test(l)) indexes.push([f[1]]);
      const rel = l.match(/@relation\([^)]*fields:\s*\[([^\]]*)\]/);
      if (rel) fks.push(rel[1].split(",").map((s) => s.trim()));
    }
    models.push({ name: m[1], fields, indexes, fks });
  }
  return models;
}

const hasLeading = (model, col) => model.indexes.some((ix) => ix[0] === col);
const tenantField = (model) => model.fields.find((f) => f === "venueId") ?? null;

function migrationFiles(svc) {
  const dir = join("services", svc, "prisma", "migrations");
  return readdirSync(dir)
    .filter((d) => existsSync(join(dir, d, "migration.sql")))
    .map((d) => ({ name: d, sql: read(join(dir, d, "migration.sql")) }));
}

function stripSqlComments(sql) {
  return sql.replace(/--.*$/gm, "");
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (e === "node_modules" || e === "generated" || e === "dist") continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (
      /\.ts$/.test(p) &&
      !/\.test\.ts$/.test(p) &&
      !p.includes("__tests__") &&
      !p.includes("/src/test/") &&
      !/\.fixtures[\w-]*\.ts$/.test(p)
    )
      out.push(p);
  }
  return out;
}

// Returns the text between the paren opened at `open` and its match.
function balanced(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "(") depth++;
    else if (src[i] === ")" && --depth === 0) return { text: src.slice(open + 1, i), end: i };
  }
  return { text: src.slice(open + 1), end: src.length };
}

function blockAfter(src, from) {
  // extent of the {...} block that starts right after `from` (brace-less loops are skipped)
  const open = from + 1 + (src.slice(from + 1).match(/^\s*/)?.[0].length ?? 0);
  if (src[open] !== "{") return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return [open, i];
  }
  return null;
}

const out = {};
let totalModels = 0;
for (const svc of SERVICES) {
  const models = parseModels(read(join("services", svc, "prisma", "schema.prisma")));
  const migs = migrationFiles(svc);
  const fkNoIndex = [];
  const noVenueIdx = [];
  const noVenueField = [];
  for (const m of models) {
    for (const fk of m.fks) {
      if (!m.indexes.some((ix) => ix[0] === fk[0])) fkNoIndex.push(`${m.name}.${fk.join("+")}`);
    }
    const t = tenantField(m);
    if (t && !hasLeading(m, t)) noVenueIdx.push(m.name);
    if (!t) noVenueField.push(m.name);
  }
  // SQL migration scans
  const notNull = [];
  const idxNoConc = [];
  const idxNoConcOldTable = [];
  for (const mig of migs) {
    const sql = stripSqlComments(mig.sql);
    const created = new Set(
      [...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)"?/gi)].map((x) => x[1])
    );
    for (const st of sql.split(";")) {
      for (const add of st.matchAll(/ADD COLUMN\s+(?:IF NOT EXISTS\s+)?[^,]*/gi)) {
        if (/NOT NULL/i.test(add[0]) && !/DEFAULT/i.test(add[0])) {
          notNull.push(mig.name);
          break;
        }
      }
      const ix = st.match(
        /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY)(?:IF NOT EXISTS\s+)?"?\w+"?\s+ON\s+(?:ONLY\s+)?"?(?:public"?\."?)?(\w+)/i
      );
      if (ix) {
        idxNoConc.push(mig.name);
        if (!created.has(ix[1])) idxNoConcOldTable.push(`${mig.name}:${ix[1]}`);
      }
    }
  }
  out[svc] = {
    models: models.length,
    migrations: migs.length,
    fkNoIndex,
    noVenueIdx,
    noVenueField: noVenueField.length,
    notNull,
    idxNoConc: idxNoConc.length,
    idxNoConcOldTable,
  };
  totalModels += models.length;
}

// Source scans: non-test .ts under services/*/src
const files = SERVICES.flatMap((s) => walk(join("services", s, "src")));
const counts = {
  transaction: 0,
  queryRaw: 0,
  executeRaw: 0,
  queryRawUnsafe: 0,
  executeRawUnsafe: 0,
  findMany: 0,
  findManyNoTake: 0,
  findManyInLoop: 0,
  readsInLoop: 0,
};
const perFile = {};
const byModel = {};
const bump = (f, k) => {
  perFile[f] ??= {};
  perFile[f][k] = (perFile[f][k] ?? 0) + 1;
};
for (const f of files) {
  const src = read(f);
  for (const k of ["transaction", "queryRaw", "executeRaw", "queryRawUnsafe", "executeRawUnsafe"]) {
    // Call sites only: `.$name(`, `.$name<T>(` or a tagged template; declarations and comments do not match.
    const call = new RegExp(`\\.\\$${k}\\s*(?:<[^\`(]*>)?\\s*[\`(]`, "g");
    const n = [...src.matchAll(call)].length;
    counts[k] += n;
    if (n) perFile[f] = { ...(perFile[f] ?? {}), [k]: n };
  }
  const reads = [];
  for (const m of src.matchAll(
    /\.(findMany|findFirst|findUnique|findUniqueOrThrow|findFirstOrThrow)\(/g
  )) {
    const open = m.index + m[0].length - 1;
    reads.push({ kind: m[1], pos: m.index, args: balanced(src, open).text });
  }
  for (const r of reads) {
    if (r.kind !== "findMany") continue;
    counts.findMany++;
    // `...paginate({ page, limit })` spreads skip/take, so it counts as bounded.
    if (!/\btake\s*[:,}]|\.\.\.paginate\(/.test(r.args)) {
      counts.findManyNoTake++;
      bump(f, "findManyNoTake");
      const model = src.slice(Math.max(0, r.pos - 40), r.pos).match(/(\w+)\s*$/)?.[1] ?? "?";
      byModel[model] = (byModel[model] ?? 0) + 1;
    }
  }
  // loop extents
  const loops = [];
  for (const m of src.matchAll(/\b(for|while)\s*(await\s*)?\(/g)) {
    const close = balanced(src, m.index + m[0].length - 1).end;
    const b = blockAfter(src, close);
    if (b) loops.push(b);
  }
  for (const m of src.matchAll(/\.(map|forEach|flatMap)\(\s*(async\s*)?\(?/g)) {
    const open = src.indexOf("(", m.index);
    const b = balanced(src, open);
    loops.push([open, b.end]);
  }
  const inLoop = (pos) => loops.some(([a, z]) => pos > a && pos < z);
  for (const r of reads) {
    if (!inLoop(r.pos)) continue;
    counts.readsInLoop++;
    if (r.kind === "findMany") {
      counts.findManyInLoop++;
      bump(f, "findManyInLoop");
    }
  }
}

if (process.argv.includes("--models"))
  console.log(
    JSON.stringify(Object.fromEntries(Object.entries(byModel).sort((a, b) => b[1] - a[1])), null, 2)
  );
else if (process.argv.includes("--detail")) console.log(JSON.stringify({ out, perFile }, null, 2));
else
  console.log(
    JSON.stringify(
      {
        totalModels,
        services: Object.fromEntries(
          Object.entries(out).map(([k, v]) => [
            k,
            {
              ...v,
              fkNoIndex: v.fkNoIndex.length,
              noVenueIdx: v.noVenueIdx.length,
              notNull: v.notNull.length,
              idxNoConcOldTable: v.idxNoConcOldTable.length,
            },
          ])
        ),
        sourceFiles: files.length,
        counts,
      },
      null,
      2
    )
  );
```

# Runbook: shadow-gate rollups and optional log drain for reservations-api

Run logs on DigitalOcean App Platform are short-lived. The availability
pipeline shadow gate (ADR-037, #10476) needs 14 days of comparison totals to
prove the pipeline agrees with the legacy path, and the folded availability
config V2 shadow soak (ADR-041, #12838) needs 48 hours of zero-mismatch reads.

Both shadow gates are now backed by a **durable PostgreSQL rollup table**
(`availability_shadow_rollups`, #12769) that accumulates per-day counts across
deploys and restarts without requiring an external third-party log drain.
External log drains remain optional for searching individual mismatch payloads
beyond DO's run-log window.

## Primary path: durable PostgreSQL shadow rollups

Every 60 seconds (and on graceful shutdown),
`services/reservations/src/services/shadow-summary.ts` emits the structured
`availability_pipeline_shadow_summary` stdout line **and** performs an atomic
`INSERT ... ON CONFLICT (day, pipeline, caller) DO UPDATE` into
`availability_shadow_rollups`. Persistence failures log
`availability_shadow_rollup_persist_failed` and never block or fail booking
requests.

### Check the shadow gate

Run the read-only gate CLI inside the `reservations-api` console (or locally
against `DATABASE_URL`):

```sh
# Availability pipeline V1 shadow gate (ADR-037, #10476) — default: 14 days
node --conditions production dist/scripts/check-shadow-gate.js

# Folded availability config V2 shadow soak (ADR-041, #12838) — default: 2 days
node --conditions production dist/scripts/check-shadow-gate.js --pipeline config_v2

# Local development equivalent via pnpm
pnpm --dir services/reservations db:check-shadow-gate [--pipeline pipeline_v1|config_v2] [--days 14] [--as-of YYYY-MM-DD]
```

Sample output:

```json
{
  "pipeline": "pipeline_v1",
  "windowDays": 14,
  "sinceDay": "2026-12-07",
  "asOfDay": "2026-12-20",
  "pass": true,
  "callers": [
    {
      "caller": "assert_bookable",
      "compared": 412,
      "mismatched": 0,
      "daysObserved": 14,
      "pass": true
    },
    {
      "caller": "availability_trace",
      "compared": 88,
      "mismatched": 0,
      "daysObserved": 14,
      "pass": true
    },
    { "caller": "list_day", "compared": 9420, "mismatched": 0, "daysObserved": 14, "pass": true }
  ]
}
```

Exit code is `0` when `pass: true` and `1` otherwise.

Gate semantics:

- **`pipeline_v1`** requires all three callers (`list_day`, `assert_bookable`,
  `availability_trace`) to have `compared > 0` and `mismatched === 0` across
  the window. A missing caller is emitted with `compared: 0, pass: false`
  because "never ran" is not "ran and agreed".
- **`config_v2`** requires `snapshot_v2` to have `compared > 0` and
  `mismatched === 0` across its 2-day (48h) window.

---

## Optional: external DigitalOcean log drain

If you also want long-term retention of full per-event mismatch payloads
(`availability_pipeline_shadow_mismatch`, `availability_v2_shadow_mismatch`),
attach a DigitalOcean log destination. The account step (choosing a provider,
creating the account and the token or endpoint) is the Owner's. This runbook
adds no real destination and holds no secret.

### Retention target

**14 days** of `reservations-api` run logs. Set it on the destination
provider (its retention or index lifecycle setting), not in the app spec. The
spec has no retention field.

### Add a destination to the app spec

The app spec lives in DigitalOcean, not in this repo. Edit it through
`doctl`.

1. `doctl apps spec get "$DO_APP_ID" > /tmp/app-spec.yaml`
2. Under the `reservations-api` entry in `services:`, add a
   `log_destinations:` list. Use the provider block that matches the
   destination the Owner created (`papertrail`, `datadog`, `logtail` or
   `open_search`). Shape, with placeholders only:

   ```yaml
   services:
     - name: reservations-api
       log_destinations:
         - name: shadow-gate-logs
           logtail:
             token: ${LOGTAIL_TOKEN} # set as a SECRET env var in the app, never inline
   ```

3. Validate before applying: `doctl apps spec validate /tmp/app-spec.yaml`
4. Apply: `doctl apps update "$DO_APP_ID" --spec /tmp/app-spec.yaml`. This
   starts a deployment. Follow it with `doctl apps list-deployments "$DO_APP_ID"`.
5. Confirm logs arrive at the destination within a few minutes of traffic.

Never paste a token into the spec file or into a PR. Keep it as an app-level
secret and reference it by variable.

### Read the shadow summary from drained logs

`services/reservations/src/services/shadow-summary.ts` writes one line per
caller at most once a minute, and only while there was traffic:

```json
{
  "msg": "availability_pipeline_shadow_summary",
  "pipeline": "pipeline_v1",
  "caller": "list_day",
  "compared": 12,
  "mismatched": 0
}
```

`caller` is one of `list_day`, `assert_bookable`, `availability_trace` (for
`pipeline_v1`) or `snapshot_v2` (for `config_v2`).

The gate holds for a caller when, across the retention window, the summed
`compared` is above 0 and the summed `mismatched` is 0. Query, as a filter on
the destination's search box:

```
msg:"availability_pipeline_shadow_summary"
```

Then group by `caller` and sum `compared` and `mismatched`. For an exported
newline-delimited JSON file, `logs.ndjson`, the same answer from `jq`:

```sh
jq -s '
  map(select(.msg == "availability_pipeline_shadow_summary"))
  | group_by(.caller)
  | map({caller: .[0].caller, compared: (map(.compared) | add), mismatched: (map(.mismatched) | add)})
  | map(. + {pass: (.compared > 0 and .mismatched == 0)})
' logs.ndjson
```

Expected when ready: all three callers present, each with `pass: true`. A
caller missing from the output never ran, which is different from running
and agreeing. Treat it as a failure.

A mismatch also logs its own line, `availability_pipeline_shadow_mismatch` (or
`availability_v2_shadow_mismatch`). Search the destination for that message to
see the inputs.

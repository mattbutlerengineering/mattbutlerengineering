# Runbook: log drain for reservations-api

Run logs on DigitalOcean App Platform are short-lived. The availability
pipeline shadow gate (ADR-037, #10476) needs 14 days of `reservations-api`
run logs to prove the pipeline agrees with the legacy path. This runbook
shows how to add a log destination and how to read the shadow summary.

The account step (choosing a provider, creating the account and the token or
endpoint) is the Owner's. See the ops ticket linked from #10476. This runbook
adds no real destination and holds no secret.

## Retention target

**14 days** of `reservations-api` run logs. Set it on the destination
provider (its retention or index lifecycle setting), not in the app spec. The
spec has no retention field.

## Add a destination to the app spec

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

## Read the shadow summary

`services/reservations/src/services/shadow-summary.ts` writes one line per
caller at most once a minute, and only while there was traffic:

```json
{
  "msg": "availability_pipeline_shadow_summary",
  "caller": "list_day",
  "compared": 12,
  "mismatched": 0
}
```

`caller` is one of `list_day`, `assert_bookable` and `availability_trace`.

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

A mismatch also logs its own line, `availability_pipeline_shadow_mismatch`.
Search the destination for that message to see the inputs.

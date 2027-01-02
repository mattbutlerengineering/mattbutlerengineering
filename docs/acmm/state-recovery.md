# ACMM State Recovery

The daily run keeps `state.json` on the orphan `metrics-data` branch as
`acmm/state.json` (#15791). That branch's history is the backup. The copy on
`main` only seeds the branch and holds the hand-set fields (`levelCap`,
`honestAuditNote`), which `scripts/acmm-data.mjs restore` takes from `main`.

## Recovery Steps

1. **Check out the data branch:**

   ```bash
   node scripts/metrics-data.mjs pull
   ```

2. **Find the last good commit:**

   ```bash
   git -C .metrics-data log --oneline -- acmm/state.json
   ```

3. **Restore it and push:**

   ```bash
   git -C .metrics-data checkout <sha> -- acmm/state.json
   node scripts/metrics-data.mjs push -m "chore(metrics): restore ACMM state"
   ```

4. **Verify with a fresh run:**

   ```bash
   gh workflow run acmm-regression.yml
   ```

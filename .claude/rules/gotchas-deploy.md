---
paths:
  - "apps/*/wrangler*"
  - "**/Dockerfile*"
  - ".do/**"
  - "infrastructure/**"
  - ".github/workflows/deploy*"
  - ".github/workflows/circuit-breaker.yml"
---

# Known gotchas: deploy and static sites

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **Static sites deploy as Cloudflare Workers with Service Bindings, never CF Pages**: cached HTML references dead bundle hashes (blank page after every deploy); headers can't fix it.
- **DO reports every non-zero build exit as `BuildJobTerminated` / "resource exhaustion"**: not diagnostic (#5677 was a missing `COPY patches ./patches`). Read `doctl apps logs <app-id> <component> --type=build --deployment <id>` (component positional). Anything the root `package.json` references by path is a build-context dependency of every image (`dockerfile-pnpm-patches.test.mjs`).
- **`Deploy Services` concludes `success` while deploying nothing when the circuit breaker is open**: check `Deploy API Services`' job conclusion. After fixing, reset (`gh workflow run circuit-breaker.yml -f force=true`) and re-dispatch.
- **A workflow-level `success` can be a skipped run** (Pulumi Deploy, Deploy Services): check the job-level conclusion.
- **DO + Pulumi dual-deploy race**: every `doctl apps create-deployment` spawns a cancelled "spec updated" deployment; Pulumi spec drift can hang `pulumi up`.

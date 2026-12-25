# Code Mode and MCP Alternatives — December 2026

> **Scope note:** On `origin/main` (`52b2de208`), this file was not yet committed alongside the proposed `ADR-081` referenced by `#13708` (tracked under `#13712`). This document records the empirical `#13708` benchmark section directly; the broader Code Mode and MCP-alternatives write-up and `ADR-081` sign-off remain tracked in `#13709` / `#13712`.

## Playwright CLI vs MCP Benchmark

Benchmark for `#13708` (2026-12-25): should Part 4/4 (`#13711`) retire `@playwright/mcp@0.0.87` from `.mcp.json` in favor of `@playwright/cli` (`playwright-cli`)?

**Verdict: NO-GO for retiring `@playwright/mcp@0.0.87` in `#13711` right now.** Keep `.mcp.json` unchanged and defer `#13711` until the standalone `@playwright/cli` package (currently `0.1.27` on npm) is pinned, installed with a matching Chromium revision, and verified on a live `/site-audit` run.

**Why the verdict is NO-GO despite real context savings:**

1. **Standalone `@playwright/cli` was not installed or executed directly.** `which playwright-cli` returned not found, and we did not install an unpinned package globally or modify `.mcp.json`. `npm view @playwright/cli` reported `0.1.27` (`github.com/microsoft/playwright-cli`, bin `playwright-cli`), depending on `playwright-core@1.67.0-alpha-2026-12-17`.
2. **All CLI runtime numbers below measure the bundled engine, not `@playwright/cli@0.1.27`.** Specifically, we ran `playwright-core@1.66.0-alpha-2026-12-10/lib/tools/cli-client/cli.js` (already cached inside `@playwright/mcp@0.0.87` under `~/.npm/_npx/e8e34d7a33c5edf0/`), which prints usage as `playwright-cli - run playwright mcp commands from terminal`.
3. **Browser revision mismatch offline.** `playwright-core@1.66.0-alpha-2026-12-10` expects Chromium revision `1259`, whereas the local cache (`/Users/mbutler/Library/Caches/ms-playwright/`) has `chromium-1255` and `chromium_headless_shell-1255`, requiring an explicit `executablePath` override to launch offline.
4. **No pin guard for CLI invocations.** `.mcp.json` is guarded by `scripts/check-mcp-servers.mjs` (exact `x.y.z` pin) and `scripts/check-mcp-json-wiring-documented.mjs`. Removing `playwright` without an equivalent CLI pin check would trade a guarded config for an unguarded command.
5. **Sandbox launch failure.** Inside the macOS sandbox, both `@playwright/mcp` and the bundled `playwright-cli` failed to launch Chromium (`Target page, context or browser has been closed` for MCP; `EPERM: operation not permitted, mkdir '/Users/mbutler/Library/Caches/ms-playwright/daemon/...'` for CLI). All successful runtime numbers below were measured outside the sandbox against an ephemeral `127.0.0.1` HTTP fixture.

### Current State

| Item                        | Value                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.mcp.json` Playwright pin  | `@playwright/mcp@0.0.87` (`npx -y @playwright/mcp@0.0.87`), guarded by `scripts/check-mcp-servers.mjs`                                            |
| Bundled engine in npx cache | `playwright-core@1.66.0-alpha-2026-12-10` (includes `lib/tools/cli-client/cli.js`; cached at `~/.npm/_npx/e8e34d7a33c5edf0/`)                     |
| Standalone npm package      | `@playwright/cli@0.1.27` (`dependencies.playwright-core`: `1.67.0-alpha-2026-12-17`) — **not installed**                                          |
| Local Playwright cache      | `chromium-1255`, `chromium_headless_shell-1255`, `firefox-1572`, `webkit-2388` (MCP's `browsers.json` expects `chromium-1259`)                    |
| `/site-audit` workflow      | [`.claude/skills/site-audit/SKILL.md`](../../.claude/skills/site-audit/SKILL.md) — curl preflight + Lighthouse + browser/mobile/console/net sweep |
| Visual capture package      | [`packages/ui-quality-capture`](../../packages/ui-quality-capture/CLAUDE.md) — uses `@playwright/test` + `@axe-core/playwright` directly, not MCP |

### Method & Environment

- **Date:** `2026-12-25` (`darwin-arm64`, Node `v22.22.3`).
- **Fixture:** Ephemeral `127.0.0.1` HTTP server serving a `3,252`-byte HTML page (`Demo Bistro` header/nav, hero CTA, 2 buttons, 5-row reservations table, footer links, responsive `@media (max-width: 600px)` rules, one `console.warn`, one `console.error`, and one `404` stylesheet `/missing-asset.css`).
- **Browser executable:** `/Users/mbutler/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing` (headless).
- **MCP invocation:** stdio JSON-RPC to `node <npx-cache>/node_modules/@playwright/mcp/cli.js --headless --executable-path <chrome> --output-dir <dir>` (`initialize`, `tools/list`, then `tools/call`).
- **CLI invocation:** `node <npx-cache>/node_modules/playwright-core/lib/tools/cli-client/cli.js -s=bench13708 <cmd>` with `--config <dir>/cli.config.json` setting `browser.launchOptions.{headless: true, executablePath: <chrome>}` and `outputDir`.
- **Token approximation:** `Math.round(bytes / 4)` (rough heuristic, not a specific tokenizer).

### Measured Upfront & Per-Action Context Overhead

| Metric / Task                                       | `@playwright/mcp@0.0.87` (raw RPC / text bytes)                                      | `playwright-core` `cli-client` (stdout bytes)                           | Disk artifact written                                          | Latency (MCP / CLI)                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------ |
| **Upfront schema (`tools/list`, 25 tools)**         | **21,882 B** RPC / **21,838 B** JSON (~5,460 tokens)                                 | **0 B** (on-demand `--help`: 7,688 B / ~1,922)                          | —                                                              | —                                    |
| `initialize` handshake                              | 183 B RPC                                                                            | —                                                                       | —                                                              | —                                    |
| Open session (`open about:blank`)                   | — (lazy launch on first tool call)                                                   | 213 B (~53 tokens)                                                      | `page-*.yml` (0 B)                                             | — / 630 ms                           |
| Resize desktop (`1280×720`)                         | 202 B RPC / 124 B text (~31 tokens)                                                  | 92 B (~23 tokens)                                                       | —                                                              | 498 ms / 55 ms                       |
| Navigate (`goto http://127.0.0.1:<port>/`)          | 438 B RPC / 354 B text (~89 tokens)                                                  | 355 B (~89 tokens)                                                      | `page-*.yml` (2,661 B), `console-*.log` (350 B)                | 52 ms / 92 ms                        |
| Console capture (`console`)                         | 443 B RPC / 365 B text (~91 tokens)                                                  | 366 B (~92 tokens)                                                      | —                                                              | 3 ms / 53 ms                         |
| Network requests (`requests`, flags 404)            | 228 B RPC / 150 B text (~38 tokens)                                                  | 151 B (~38 tokens)                                                      | —                                                              | 1 ms / 54 ms                         |
| Desktop snapshot (`snapshot`, inline)               | 3,062 B RPC / 2,823 B text (~706 tokens)                                             | 2,824 B (~706 tokens)                                                   | —                                                              | 5 ms / 57 ms                         |
| Desktop snapshot (`snapshot --filename snap.yml`)\* | not tested on MCP                                                                    | **86 B**                                                                | `snap.yml` (written to disk)                                   | —                                    |
| Desktop screenshot (**default, no filename**)       | **89,940 B** RPC (**89,520 B** base64 + 287 B text)\*\*                              | **288 B** (file path only, no base64)\*                                 | `page-*.png` (67,139 B on MCP)                                 | 35 ms / —                            |
| Desktop screenshot (`--filename desktop.png`)       | 304 B RPC / 221 B text (~55 tokens)                                                  | 222 B (~56 tokens)                                                      | `desktop.png` (67,139 B both)                                  | 28 ms / 75 ms                        |
| Resize mobile (`375×812`)                           | 167 B RPC / 90 B text (~23 tokens)                                                   | 91 B (~23 tokens)                                                       | —                                                              | 3 ms / 57 ms                         |
| Mobile snapshot (`snapshot`, inline)                | 3,063 B RPC / 2,823 B text (~706 tokens)                                             | 2,824 B (~706 tokens)                                                   | —                                                              | 5 ms / 54 ms                         |
| Mobile screenshot (`--filename mobile.png`)         | 302 B RPC / 218 B text (~55 tokens)                                                  | 219 B (~55 tokens)                                                      | `mobile.png` (55,226 B both)                                   | 34 ms / 72 ms                        |
| Close session (`close`)                             | —                                                                                    | 29 B (~7 tokens)                                                        | —                                                              | — / 101 ms                           |
| **Core 9-step total (with `--filename` shots)**     | **8,209 B** RPC / **7,168 B** text + **21,838 B** schema = **29,006 B** text+schema  | **7,144 B** stdout (7,386 B incl. `open`+`close`) + **0 B** upfront     | 125,376 B PNG+YML+log (CLI incl. `cli.config.json`: 125,770 B) | 629 ms / 569 ms (+731 ms open+close) |
| **Core 9-step total (default desktop shot)**        | **97,845 B** RPC (incl. 89,520 B base64) + **21,882 B** `tools/list` = **119,727 B** | **7,210 B** (replacing 222 B with 288 B default shot) + **0 B** upfront | Same PNGs on disk                                              | —                                    |

\* Measured in a follow-up run against a minimal `<h1>Hi</h1><a href=/x>Go</a>` fixture on the same `playwright-core` `cli-client` binary.
\*\* `@playwright/mcp@0.0.87` `browser_take_screenshot` with `{}` returns `content: [{ type: "image", data: "<89,520 B base64>" }, { type: "text", text: "..." }]` **and** writes the `67,139` B PNG to disk.

### Key Findings

1. **Both tools share the same response formatter.** Per-action text output for `resize`, `goto`/`navigate`, `console`, `requests`, `snapshot`, and `screenshot --filename` is byte-for-byte nearly identical (`7,168 B` MCP text vs `7,144 B` CLI stdout across the 9 core steps).
2. **The real context savings are upfront schema + default screenshot encoding:**
   - **Upfront:** CLI saves **21,838 B** (~5,460 tokens) of `tools/list` schema on every agent session that never opens a browser.
   - **Default screenshot:** CLI saves **89,652 B** of raw RPC payload (`89,940 B` → `288 B`, **99.7% smaller**) by returning a disk path instead of base64 PNG data when `filename` is omitted.
   - **Snapshot-to-disk:** `playwright-cli snapshot --filename snap.yml` drops stdout from `2,824 B` to **`86 B`** (**97.0% smaller**) while keeping the YAML on disk for targeted grep/read.
3. **`packages/ui-quality-capture` is unaffected by either tool.** It uses `@playwright/test` (`Page`) and `@axe-core/playwright` (`AxeBuilder`) directly inside `apps/*/e2e/ui-quality.capture.ts` (including `revealLazyContent`, `fullPage: true`, fold shots, SHA-256 hashing, and `manifest.jsonl`), not `@playwright/mcp` or `@playwright/cli`.

### Parity & Gap Matrix

| Requirement (`/site-audit` / `ui-quality-capture`) | `@playwright/mcp@0.0.87` (25 tools)      | Bundled `playwright-cli` (`cli-client`)         | Gap / Note                                                                         |
| -------------------------------------------------- | ---------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| Navigate & title/console summary                   | `browser_navigate`                       | `open` / `goto`                                 | Full parity; both auto-save snapshot YAML + console log to disk                    |
| Console errors & warnings                          | `browser_console_messages`               | `console [min-level]`                           | Full parity (captured 2 errors + 1 warning including 404 resource error)           |
| Network 4xx/5xx request inspection                 | `browser_network_requests` / `_request`  | `requests` / `request <index>`                  | Full parity (flagged `GET /missing-asset.css => [404] Not Found`)                  |
| DOM / accessibility snapshot                       | `browser_snapshot`                       | `snapshot` (`--filename <file>`)                | Full parity; `--filename` keeps large trees out of prompt context                  |
| Screenshot capture                                 | `browser_take_screenshot`                | `screenshot` (`--filename <file>`)              | CLI avoids base64 bloat by default; MCP requires `filename` to avoid inline base64 |
| Mobile viewport (`375×812`)                        | `browser_resize`                         | `resize 375 812` / `open --device "iphone 15"`  | Full parity; CLI adds `--device` / `--mobile` presets                              |
| Reduced motion / color scheme emulation            | `browser_emulate_media`                  | `set-reduced-motion` / `set-color-scheme`       | Full parity                                                                        |
| `fullPage` + `axe-core` + `manifest.jsonl`         | Not built-in (`browser_run_code_unsafe`) | Not built-in (`run-code`)                       | Keep `packages/ui-quality-capture` on `@playwright/test` + `@axe-core/playwright`  |
| Exact-version pin check in CI                      | Guarded by `check-mcp-servers.mjs`       | **Missing**                                     | Blocker for retiring `.mcp.json` entry without replacing version guard             |
| Offline sandbox launch (macOS)                     | Fails (Mach port/sandbox restriction)    | Fails (`EPERM` creating `ms-playwright/daemon`) | Both require host execution or `/site-audit` curl preflight exit 0                 |

### Reproducible Commands

```bash
# 1. Confirm standalone @playwright/cli availability (without mutating .mcp.json)
which playwright-cli || echo "playwright-cli not installed globally"
npm view @playwright/cli version description repository.url bin dependencies --json

# 2. Inspect @playwright/mcp@0.0.87 tools/list schema overhead (offline, from npx cache)
NPX_PW="$HOME/.npm/_npx/e8e34d7a33c5edf0/node_modules"
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"probe","version":"1.0"}}}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n' \
  | node "$NPX_PW/@playwright/mcp/cli.js" --headless

# 3. Inspect bundled playwright-cli help size (offline, same npx cache)
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" --help | wc -c

# 4. Run a local session with the bundled cli-client (requires writable ms-playwright/daemon + matching Chromium or cli.config.json executablePath)
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit open "http://127.0.0.1:4173/"
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit resize 375 812
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit console
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit requests
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit snapshot --filename snap.yml
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit screenshot --filename mobile.png
node "$NPX_PW/playwright-core/lib/tools/cli-client/cli.js" -s=audit close
```

### Recommendation for Part 4/4 (`#13711`)

1. **Decision: NO-GO (defer `#13711`).** Do not remove `playwright` from `.mcp.json` yet.
2. **Unblock conditions to revisit and flip to GO:**
   - Pin an exact `@playwright/cli@x.y.z` version (e.g., `0.1.27` once reviewed) and confirm a matching Chromium revision is available in the local cache / CI setup without ad-hoc `executablePath` overrides.
   - Run one end-to-end `/site-audit` sweep against `https://mattbutlerengineering.com` (outside a sandboxed egress-blocked container) using the standalone `@playwright/cli` binary, verifying auth-gated login-landing capture and `snapshot --filename` ergonomics.
   - Add a pin/doc check covering the CLI package version (matching what `scripts/check-mcp-servers.mjs` enforces for `.mcp.json`).
3. **Interim zero-risk win while `.mcp.json` stays on `@playwright/mcp@0.0.87`:** Always pass `filename` to `browser_take_screenshot` in interactive agent sessions to avoid the `89,520`-byte inline base64 PNG payload.

## Not verified

- Runtime behavior, stdout size, and flags of standalone `@playwright/cli@0.1.27` (depends on `playwright-core@1.67.0-alpha-2026-12-17`); only the bundled `playwright-core@1.66.0-alpha-2026-12-10` `lib/tools/cli-client/cli.js` was executed.
- Live `/site-audit` execution against `https://mattbutlerengineering.com` (Cloudflare Bot Management, Auth0 login landing, real SPA DOM size where snapshots are larger than our 3,252-byte fixture).
- `browser_snapshot` with a `filename` argument on `@playwright/mcp@0.0.87`.
- Token counts under a real Anthropic or Gemini tokenizer (all token counts use the `bytes / 4` heuristic).
- `webmcp-list` / `webmcp-call` commands exposed by the bundled `cli-client`.

# Technology Evaluations

Point-in-time evaluations of third-party tools, providers, and architectural choices for this monorepo. Each file is a dated snapshot — it reflects the landscape and our stack at the time of writing, not necessarily today.

> **Adding one:** name the file `YYYY-MM-DD-<topic>.md`, start with an `# <Title> — <Month Year>` H1, and add a row to the table below. Keep the format of a recent entry (Current State table → landscape → recommendation/verdict).

## Index

| Date       | Evaluation                                                                             | Topic                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 2026-12-25 | [Paired Ablation: `tobi/qmd` vs `rg` + `trace.py`](./2026-12-25-qmd-ablation.md)       | Ablation (#13282, n=3 × 10 tasks): SKIP — 100% pass both arms, qmd +5.4% median tokens, +35.7% cost, 2.45× slower       |
| 2026-12-24 | [Code Mode and alternatives to MCP](./2026-12-24-code-mode-and-mcp-alternatives.md)    | Evaluation: hybrid read-only Code Mode alongside narrow MCP; empirical Playwright CLI vs MCP benchmark (NO-GO for now)  |
| 2026-12-21 | [tRPC vs Fastify + `defineEndpoint` + OpenAPI](./trpc-vs-define-endpoint.md)           | Evaluation (#12959): stay on Fastify + `defineEndpoint` + OpenAPI; widen parity guard, ratchet routes, add query helper |
| 2026-12-13 | [CI, Actions, docs and ADR practices](./2026-12-13-ci-actions-docs-adr-practices.md)   | Audit and research (#12082): no job timeouts or workflow linter; actionlint + zizmor, lychee, keep check-adr            |
| 2026-12-13 | [Chat, agent and MCP practices](./2026-12-13-chat-agent-mcp-practices.md)              | Audit and research (#12064): what the agent service does today, gaps ranked by venue impact                             |
| 2026-12-13 | [Infrastructure and deploy practices](./2026-12-13-infrastructure-deploy-practices.md) | Audit and research (#12084): Pulumi and deploy practice, gaps as categories only                                        |
| 2026-12-13 | [Prisma and Postgres practices](./2026-12-13-prisma-postgres-practices.md)             | Audit and research (#12079): schemas, migrations and queries, gaps ranked by guest and venue impact                     |
| 2026-12-13 | [Security practices](./2026-12-13-security-practices.md)                               | Audit and research (#12066): categories only, details with Owner                                                        |
| 2026-12-13 | [Testing practices](./2026-12-13-testing-practices.md)                                 | Audit and research (#12068): vitest versions, coverage and retry settings                                               |
| 2026-12-10 | [Agent outbound network paths](./2026-12-10-agent-outbound-network-paths.md)           | Which agent runs can send repo contents out (#11675): Actions runners have no egress filter                             |
| 2026-12-09 | [MCP per-agent identity (WAG)](./2026-12-09-mcp-agent-identity-wag.md)                 | Workload Authorization Grant (#11608): not now, one access token per agent                                              |
| 2026-12-09 | [Cloudflare cf CLI vs Wrangler](./2026-12-09-cloudflare-cf-cli-vs-wrangler.md)         | cf 1.0 GA (#11579): stay on Wrangler, upgrade 3 to 4 first (#11590)                                                     |
| 2026-11-11 | [Dynamic Invite og:image](./2026-11-11-dynamic-invite-og-image.md)                     | Satori + resvg-wasm at the edge (#8668): fits size, fails Free-plan 10 ms CPU                                           |
| 2026-10-24 | [Generative UI Bake-off: Claude Haiku 5.5](./2026-10-24-gen-ui-bakeoff-anthropic.md)   | Deciding bake-off arm (#6948): 100%/100%, $0.70/1k cached; Haiku 5.5 confirmed                                          |
| 2026-10-22 | [Generative UI Bake-off: Gemini Free Tier](./2026-10-22-gen-ui-bakeoff-gemini.md)      | First live bake-off arm (#6948): valid-spec rates at $0 on the free tier                                                |
| 2026-06-14 | [Popular AI Dev Repos (Skills, Agents, Harnesses)](./2026-06-14-ai-dev-repos.md)       | Ruflo, mattpocock/skills, CodeGraph + skill collections; mapped to our stack                                            |
| 2026-06-14 | [AI Tools for Software Development](./2026-06-14-ai-dev-tools.md)                      | AI editors, terminal agents, code-review, and MCP; mapped to our stack                                                  |
| 2026-06-14 | [AI Tools for React Development](./2026-06-14-ai-tools-react.md)                       | AI editors, app builders, and in-app SDKs for React; mapped to our stack                                                |
| 2026-05-09 | [Multi-Agent Orchestrator](./2026-05-09-multi-agent-orchestrator.md)                   | Orchestrators for Claude/Gemini/OpenCode                                                                                |
| 2026-04-05 | [Root Signals](./2026-04-05-root-signals.md)                                           | Agent self-improvement / eval signals                                                                                   |
| 2026-03-27 | [AI Providers for Generative UI](./2026-03-27-ai-providers-generative-ui.md)           | LLM providers for generative UI                                                                                         |
| 2026-03-27 | [Generative UI Frameworks](./2026-03-27-generative-ui-frameworks.md)                   | Frameworks for generative/JSON-driven UI                                                                                |
| 2026-03-25 | [Routing Architecture](./2026-03-25-routing-architecture.md)                           | App routing approach                                                                                                    |
| 2026-02-26 | [Analytics & Feature Flags](./2026-02-26-analytics-feature-flags.md)                   | Product analytics + feature flags                                                                                       |
| 2026-02-26 | [Auth Providers](./2026-02-26-auth-providers.md)                                       | Authentication providers                                                                                                |
| 2026-02-26 | [Background Jobs](./2026-02-26-background-jobs.md)                                     | Background jobs / task queue                                                                                            |
| 2026-02-26 | [Caching](./2026-02-26-caching.md)                                                     | Caching layer                                                                                                           |
| 2026-02-26 | [CI/CD Providers](./2026-02-26-ci-cd-providers.md)                                     | Build / runner providers                                                                                                |
| 2026-02-26 | [Database Providers](./2026-02-26-database-providers.md)                               | Database providers                                                                                                      |
| 2026-02-26 | [E2E Testing](./2026-02-26-e2e-testing.md)                                             | End-to-end testing framework                                                                                            |
| 2026-02-26 | [Email & SMS Providers](./2026-02-26-email-sms-providers.md)                           | Transactional email / SMS                                                                                               |
| 2026-02-26 | [Frontend Meta-Frameworks](./2026-02-26-frontend-meta-frameworks.md)                   | Frontend meta-framework                                                                                                 |
| 2026-02-26 | [Hosting / PaaS Providers](./2026-02-26-hosting-providers.md)                          | Hosting / PaaS                                                                                                          |
| 2026-02-26 | [IaC Tooling](./2026-02-26-iac-tooling.md)                                             | Infrastructure-as-code tooling                                                                                          |
| 2026-02-26 | [Monorepo Tooling](./2026-02-26-monorepo-tooling.md)                                   | Monorepo package manager / build orchestrator                                                                           |
| 2026-02-26 | [Object Storage](./2026-02-26-object-storage.md)                                       | Object storage                                                                                                          |
| 2026-02-26 | [Observability / Monitoring](./2026-02-26-observability-monitoring.md)                 | Observability + monitoring                                                                                              |
| 2026-02-26 | [Payment Processing](./2026-02-26-payment-processing.md)                               | Payment processing                                                                                                      |
| 2026-02-26 | [Real-Time Updates](./2026-02-26-real-time.md)                                         | Real-time updates                                                                                                       |

## Related

- Active third-party evaluation **queue** (what to evaluate next) is tracked in the AI assistant's project memory, not here.
- Tool-adoption decisions that change the codebase should also land as an ADR in [`docs/adr/`](../adr/).

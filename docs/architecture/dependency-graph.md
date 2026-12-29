# Dependency Graph

> **Auto-generated** — do not edit manually.
> Regenerate with `pnpm graph`.

Inter-workspace dependency relationships between `@mbe/*` packages.

```mermaid
flowchart TD
  subgraph apps["Frontend Apps"]
    gen["gen"]
    hospitality["hospitality"]
    marketing["marketing"]
    nav["nav"]
    rialto_web["rialto-web"]
    shell["shell"]
  end
  subgraph services["Backend Services"]
    agent_service["agent"]
    reservations_service["reservations"]
    users_service["users"]
  end
  subgraph packages["Shared Packages"]
    agent_core["agent-core"]
    api_client["api-client"]
    auth["auth"]
    availability["availability"]
    cancellation_policy["cancellation-policy"]
    config["config"]
    database["database"]
    gh_client["gh-client"]
    hospitality_sidenav["hospitality-sidenav"]
    mfe["mfe"]
    rialto["rialto"]
    rialto_catalog["rialto-catalog"]
    rialto_plugin["rialto-plugin"]
    sentry["sentry"]
    service_bootstrap["service-bootstrap"]
    site_nav["site-nav"]
    types["types"]
    ui_quality_capture["ui-quality-capture"]
  end
  subgraph tools["Developer Tools"]
    cli["cli"]
    mutation_testing["mutation-testing"]
    route_contract["route-contract"]
  end
  subgraph scripts_dir["Automation Scripts"]
    scripts["scripts"]
  end

  gen --> rialto
  gen --> api_client
  gen --> auth
  gen --> mfe
  gen --> rialto_catalog
  gen --> sentry
  gen --> site_nav
  gen --> config
  hospitality --> rialto
  hospitality --> api_client
  hospitality --> auth
  hospitality --> availability
  hospitality --> cancellation_policy
  hospitality --> mfe
  hospitality --> rialto_catalog
  hospitality --> sentry
  hospitality --> site_nav
  hospitality --> types
  hospitality --> config
  hospitality --> ui_quality_capture
  marketing --> rialto
  marketing --> mfe
  marketing --> sentry
  marketing --> site_nav
  marketing --> config
  marketing --> ui_quality_capture
  nav --> rialto
  nav --> mfe
  nav --> site_nav
  nav --> config
  rialto_web --> rialto
  rialto_web --> api_client
  rialto_web --> mfe
  rialto_web --> sentry
  rialto_web --> site_nav
  rialto_web --> config
  rialto_web --> ui_quality_capture
  shell --> mfe
  shell --> config
  agent_service --> agent_core
  agent_service --> api_client
  agent_service --> auth
  agent_service --> availability
  agent_service --> database
  agent_service --> rialto_catalog
  agent_service --> sentry
  agent_service --> service_bootstrap
  agent_service --> types
  agent_service --> config
  reservations_service --> auth
  reservations_service --> availability
  reservations_service --> cancellation_policy
  reservations_service --> database
  reservations_service --> sentry
  reservations_service --> service_bootstrap
  reservations_service --> types
  reservations_service --> config
  users_service --> auth
  users_service --> database
  users_service --> sentry
  users_service --> service_bootstrap
  users_service --> types
  users_service --> config
  agent_core --> api_client
  agent_core --> types
  agent_core --> config
  api_client --> types
  api_client --> config
  auth --> types
  auth --> config
  availability --> types
  availability --> config
  cancellation_policy --> config
  database --> config
  gh_client --> config
  hospitality_sidenav --> config
  mfe --> rialto
  mfe --> config
  rialto --> config
  rialto_catalog --> rialto
  rialto_catalog --> config
  rialto_plugin --> rialto
  rialto_plugin --> config
  sentry --> config
  service_bootstrap --> auth
  service_bootstrap --> database
  service_bootstrap --> sentry
  service_bootstrap --> types
  service_bootstrap --> config
  site_nav --> config
  types --> config
  ui_quality_capture --> config
  cli --> agent_core
  cli --> api_client
  cli --> gh_client
  cli --> types
  cli --> config
  route_contract --> agent_service
  route_contract --> api_client
  route_contract --> config
  route_contract --> reservations_service
  route_contract --> service_bootstrap
  route_contract --> types
  route_contract --> users_service
  scripts --> agent_core
  scripts --> gh_client

  classDef frontend fill:#e0f2fe,stroke:#0284c7
  classDef backend fill:#fef3c7,stroke:#d97706
  classDef shared fill:#e0e7ff,stroke:#4f46e5
  classDef tooling fill:#f0fdf4,stroke:#16a34a
  classDef entrypoint fill:#fdf4ff,stroke:#a21caf,stroke-dasharray: 5 5
  class gen frontend
  class hospitality frontend
  class marketing frontend
  class nav frontend
  class rialto_web frontend
  class shell frontend
  class agent_service backend
  class reservations_service backend
  class users_service backend
  class agent_core shared
  class api_client shared
  class auth shared
  class availability shared
  class cancellation_policy shared
  class config shared
  class database shared
  class gh_client shared
  class hospitality_sidenav shared
  class mfe shared
  class rialto shared
  class rialto_catalog shared
  class rialto_plugin entrypoint
  class sentry shared
  class service_bootstrap shared
  class site_nav shared
  class types shared
  class ui_quality_capture shared
  class cli tooling
  class mutation_testing tooling
  class route_contract tooling
  class scripts shared
```

## Legend

| Color | Category |
|-------|----------|
| Blue | Frontend Apps (`apps/*`) |
| Amber | Backend Services (`services/*`) |
| Indigo | Shared Packages (`packages/*`) |
| Green | Developer Tools (`tools/*`) |
| Purple (dashed) | Entrypoint package — invoked externally (CLI bin, MCP config, build plugin), so it has no internal importers by design |

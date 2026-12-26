/**
 * Architecture fitness rules for the file-level import graph.
 * Complements scripts/check-circular-deps.js (package.json-level) with
 * source-level cycle and layer-boundary enforcement.
 *
 * Run: pnpm check:boundaries
 */

const { resolutionFingerprint } = require("./scripts/lib/depcruise-cache-key.cjs");

/** Every workspace root `check:boundaries` scans (tests/ is test code throughout, see TEST_PATHS). */
const ALL_SOURCE = "^(apps|services|packages|tools|infrastructure|plugins|scripts)/";

/** Source files allowed to depend on devDependencies / other test code. */
const TEST_PATHS = [
  "\\.test\\.[cm]?[jt]sx?$",
  "\\.spec\\.[cm]?[jt]sx?$",
  "\\.stories\\.[cm]?[jt]sx?$",
  "(^|/)__tests__/",
  "(^|/)__mocks__/",
  "(^|/)test/",
  "(^|/)tests/",
  "(^|/)e2e/",
  "(^|/)vitest\\.",
  "(^|/)playwright\\.",
  "(^|/)vite\\.config\\.",
];

module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular imports cause init-order bugs and block refactors.",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-cross-service",
      severity: "error",
      comment:
        "Services are independently deployable — share code via packages/*, never import a sibling service.",
      from: { path: "^services/([^/]+)/" },
      to: { path: "^services/", pathNot: "^services/$1/" },
    },
    {
      name: "packages-no-upward",
      severity: "error",
      comment: "Shared packages must not depend on apps or services (layer inversion).",
      from: { path: "^packages/" },
      to: { path: "^(apps|services)/" },
    },
    {
      name: "apps-not-imported",
      severity: "error",
      comment: "Apps are leaf deployables — nothing outside an app may import from it.",
      from: { pathNot: "^apps/([^/]+)/" },
      to: { path: "^apps/" },
    },
    {
      name: "rialto-stays-pure",
      severity: "error",
      comment: "Rialto is a browser UI library — no server-side packages or services.",
      from: { path: "^packages/rialto/" },
      to: { path: "^(services/|packages/(database|service-bootstrap|jobs)/)" },
    },
    {
      name: "edge-worker-stays-pure",
      severity: "error",
      comment:
        "The edge worker runs on Cloudflare's edge runtime — no Node-only services or database packages.",
      from: { path: "^infrastructure/worker/" },
      to: { path: "^(services/|packages/database/)" },
    },
    {
      name: "no-cross-app",
      severity: "error",
      comment:
        "Apps are independent deployables — share code via packages/*, never import a sibling app. Tests and e2e harnesses may reach across.",
      from: { path: "^apps/([^/]+)/", pathNot: TEST_PATHS },
      to: { path: "^apps/", pathNot: "^apps/$1/" },
    },
    {
      name: "not-to-test",
      severity: "error",
      comment:
        "Runtime code must not import test code (src/test/, __tests__, e2e). Data the product needs at runtime belongs in src/data/ or a package.",
      from: {
        path: ALL_SOURCE,
        pathNot: [
          ...TEST_PATHS,
          "(^|/)prisma/seed\\.ts$",
          "(^|/)vitest\\.setup\\.",
          "(^|/)src/stories/",
        ],
      },
      to: { path: TEST_PATHS },
    },
    {
      name: "pure-domain-engines",
      severity: "error",
      comment:
        "ADR-030: availability and cancellation-policy are pure engines — no I/O, framework, node core or third-party runtime deps, and only @mbe/types from the workspace.",
      from: {
        path: "^packages/(availability|cancellation-policy)/src/",
        pathNot: TEST_PATHS,
      },
      to: {
        dependencyTypes: ["core", "npm", "npm-dev", "npm-peer", "npm-optional"],
        dependencyTypesNot: ["type-only"],
        pathNot: "^packages/types/",
      },
    },
    {
      name: "pure-domain-engines-workspace",
      severity: "error",
      comment:
        "ADR-030: the pure engines may import only themselves and @mbe/types from the workspace. Workspace packages resolve to source paths, so the npm check above does not see them.",
      from: {
        path: "^packages/(availability|cancellation-policy)/src/",
        pathNot: TEST_PATHS,
      },
      to: {
        path: "^(apps|services|packages|tools|plugins)/",
        pathNot: ["^packages/types/", "^packages/$1/"],
      },
    },
    {
      name: "service-lib-is-below-routes",
      severity: "error",
      comment:
        "Inside a service, src/lib is a utility layer — it may not import src/routes or src/services.",
      from: { path: "^services/([^/]+)/src/lib/", pathNot: TEST_PATHS },
      to: { path: "^services/$1/src/(routes|services)/" },
    },
    {
      name: "services-not-to-routes",
      severity: "error",
      comment:
        "Routes are the top layer of a service (HTTP adapters). Business logic in src/services must not import from src/routes — move the shared helper down into src/lib or src/services.",
      from: { path: "^services/([^/]+)/src/services/", pathNot: TEST_PATHS },
      to: { path: "^services/$1/src/routes/" },
    },
    {
      name: "types-is-leaf",
      severity: "error",
      comment: "@mbe/types is the dependency root — it may not import any other workspace package.",
      from: { path: "^packages/types/src/" },
      to: { path: "^(apps|services|packages|tools|plugins)/", pathNot: "^packages/types/" },
    },
    {
      name: "services-no-ui-packages",
      severity: "error",
      comment:
        "Services run on Node and render no UI — keep React/browser packages out (rialto-catalog is data and stays allowed).",
      from: { path: "^services/", pathNot: TEST_PATHS },
      to: {
        path: "^packages/(rialto|site-nav|hospitality-sidenav)/|^packages/auth/src/react/",
      },
    },
    {
      name: "apps-no-server-packages",
      severity: "error",
      comment:
        "Apps ship to the browser — server-only packages and services are reached over HTTP via @mbe/api-client.",
      from: { path: "^apps/", pathNot: TEST_PATHS },
      to: { path: "^(services/|packages/(database|service-bootstrap|jobs)/)" },
    },
    {
      name: "packages-not-to-tooling",
      severity: "error",
      comment:
        "Shipped packages and services must not depend on repo tooling (tools/, plugins/, scripts/).",
      from: { path: "^(packages|services)/", pathNot: TEST_PATHS },
      to: { path: "^(tools|plugins|scripts)/" },
    },
    {
      name: "browser-no-node-core",
      severity: "error",
      comment:
        "Browser source must not import node core modules (fs, path, url...) — they break the Vite bundle.",
      from: {
        path: "^(apps/(hospitality|marketing|rialto-web|shell|gen)|packages/(rialto|site-nav|hospitality-sidenav|api-client))/src/",
        pathNot: [
          ...TEST_PATHS,
          // Imported only by *.test.ts style-scale tests; reads source files from disk.
          "(^|/)apps/hospitality/src/style-scan\\.ts$",
        ],
      },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "no-non-package-json",
      severity: "error",
      comment: "Import of an npm package that package.json does not declare.",
      from: {},
      to: { dependencyTypes: ["npm-no-pkg", "npm-unknown"] },
    },
    {
      name: "no-duplicate-dep-types",
      severity: "error",
      comment:
        "A package declared as more than one dependency type (e.g. dependencies and devDependencies).",
      from: {},
      to: { moreThanOneDependencyType: true, dependencyTypesNot: ["type-only"] },
    },
    {
      name: "not-to-deprecated",
      severity: "error",
      comment: "Import of a deprecated npm package.",
      from: {},
      to: { dependencyTypes: ["deprecated"] },
    },
    {
      name: "no-deprecated-core",
      severity: "error",
      comment:
        "Import of a deprecated node core module. async_hooks is left out: it hosts the stable AsyncLocalStorage.",
      from: {},
      to: {
        dependencyTypes: ["core"],
        path: "^(node:)?(punycode|domain|constants|sys|_linklist|_stream_wrap)$",
      },
    },
    {
      name: "not-to-unresolvable",
      severity: "error",
      comment: "Import that cannot be resolved — a typo, missing install or deleted file.",
      from: {},
      // virtual:shipped-* exist only inside vite (apps/marketing/pwa/shipped-data.ts).
      to: { couldNotResolve: true, pathNot: "^virtual:shipped-" },
    },
    {
      name: "not-to-dev-dep",
      severity: "error",
      comment:
        "Production source may not import devDependencies — breaks at deploy time when devDeps are pruned.",
      from: { path: ALL_SOURCE, pathNot: TEST_PATHS },
      to: {
        dependencyTypes: ["npm-dev"],
        dependencyTypesNot: ["type-only"],
        pathNot: ["node_modules/@types/"],
      },
    },
    {
      name: "no-orphans",
      severity: "warn",
      comment: "Module no one imports — dead code or a missing wire-up.",
      from: {
        orphan: true,
        pathNot: [
          "\\.d\\.ts$",
          "(^|/)index\\.[cm]?[jt]sx?$",
          "(^|/)(vitest|vite|playwright|eslint|prettier|tsup|rollup|tailwind|postcss)[^/]*\\.config\\.",
          "(^|/)prisma/seed\\.ts$",
          "(^|/)setupTests\\.[jt]s$",
          "(^|/)test-setup\\.[jt]s$",
          "(^|/)\\.[^/]+\\.(js|cjs|mjs|ts)$",
          "(^|/)scripts/",
          "(^|/)infrastructure/pulumi/github\\.ts$",
          // Compile-time contracts checked by `pnpm typecheck`, never imported.
          "(^|/)[^/]+\\.typecheck\\.[cm]?[jt]sx?$",
          // Fixtures may be loaded by URL (`new URL("./x.fixture.ts", import.meta.url)`),
          // which the import graph cannot see. knip still reports an unreferenced one.
          "(^|/)[^/]+\\.fixture\\.[cm]?[jt]sx?$",
          ...TEST_PATHS,
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: {
      path: [
        "(^|/)dist/",
        "(^|/)build/",
        "(^|/)coverage/",
        "(^|/)storybook-static/",
        "(^|/)\\.storybook/",
        "(^|/)playwright-report/",
        "(^|/)test-results/",
        "(^|/)node_modules/",
        "src/generated/",
        "\\.d\\.m?ts$",
      ],
    },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      // "mbe-source" leads so depcruise resolves workspace packages like
      // @mattbutlerengineering/rialto to tracked source files without a prior `pnpm build`.
      conditionNames: ["mbe-source", "types", "import", "require", "default"],
      mainFields: ["module", "main", "types"],
    },
    // Namespaced by a fingerprint of the lockfile and built workspace dist/
    // folders: the cache only tracks cruised files, so a pre-build result
    // would otherwise be replayed after the build.
    cache: {
      folder: `node_modules/.cache/dependency-cruiser/${resolutionFingerprint(__dirname)}`,
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};

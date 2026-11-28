/**
 * The `lighthouse` sensor entry copied verbatim from the committed
 * `apps/marketing/public/sensor-report.json` generated 2026-11-28 (the
 * 2026-11-23 collection). Its shape is what `scripts/sensors-registry.mjs`'s
 * `lighthouse` entry returns when a summary row exists. Test data only.
 */
export const REAL_LIGHTHOUSE_SENSOR = {
  available: true,
  surface_count: 7,
  scored_count: 7,
  surfaces: [
    {
      url: "/acmm.html",
      scores: { performance: 0.99, a11y: 1, "best-practices": 1, seo: 0.63 },
      last_audit: "2026-11-23",
    },
    {
      url: "/rialto/index.html",
      scores: { performance: 0.99, a11y: 1, "best-practices": 1, seo: 1 },
      last_audit: "2026-11-23",
    },
    {
      url: "/ai-health.html",
      scores: { performance: 0.99, a11y: 1, "best-practices": 1, seo: 0.63 },
      last_audit: "2026-11-23",
    },
    {
      url: "/rialto/demos/index.html",
      scores: { performance: 0.99, a11y: 1, "best-practices": 1, seo: 1 },
      last_audit: "2026-11-23",
    },
    {
      url: "/index.html",
      scores: { performance: 0.9, a11y: 1, "best-practices": 1, seo: 1 },
      last_audit: "2026-11-23",
    },
    {
      url: "/metrics.html",
      scores: { performance: 0.99, a11y: 1, "best-practices": 1, seo: 0.63 },
      last_audit: "2026-11-23",
    },
    {
      url: "/shipped.html",
      scores: { performance: 0.99, a11y: 1, "best-practices": 1, seo: 0.63 },
      last_audit: "2026-11-23",
    },
  ],
} as const;

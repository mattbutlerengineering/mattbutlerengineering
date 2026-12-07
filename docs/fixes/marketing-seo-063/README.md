# Marketing SEO 0.63 on /acmm.html, /ai-health.html, /metrics.html, /shipped.html (#10828)

**Verdict: real page defect, reached through the tracker's URL form.**

The weekly Lighthouse tracker (`lighthouse.yml`, LHCI static server) audits the
prerendered shells by file name (`/acmm.html`). Local Lighthouse 12.6.1 on the
built `dist`:

| URL         | SEO  | Failing audit                                            |
| ----------- | ---- | -------------------------------------------------------- |
| /index.html | 1.00 | none (the router redirects it to `/`, #8980)             |
| /acmm.html  | 0.63 | `is-crawlable`: `<meta name="robots" content="noindex">` |

Cause: `useRouteMeta` matched `/acmm.html` against `ROUTE_META`; only the
catch-all `*` (soft 404, `noindex`) matched, and it overwrote the prerendered
head. Same for `/ai-health.html`, `/metrics.html`, `/shipped.html`, `/status.html`.

Fix: `App.tsx` redirects each `/<name>.html` to `/<name>` like `/index.html`.
After the fix acmm and shipped score SEO 1.0 locally. Pinned by
`src/route-meta.test.tsx` ("serves /%s.html as the clean route"). The next
weekly `lighthouse.yml` run confirms the live tracker value.

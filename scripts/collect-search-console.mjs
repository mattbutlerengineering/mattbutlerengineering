#!/usr/bin/env node

/**
 * Collect Google Search Console performance for mattbutlerengineering.com.
 *
 * Stores daily clicks, impressions, CTR and position, plus top-N breakdowns by
 * page and by query, as one row in the `search-console` metric.
 *
 * Credential: `GSC_SERVICE_ACCOUNT_JSON` (a Google service account key, JSON).
 * With none set the collector says it skipped, writes nothing and exits 0, so
 * no check goes red while the Owner has not created the account (#11321).
 * With one set, an auth error or an empty response throws: a failed fetch is
 * never recorded as zeros.
 *
 * Property: `GSC_SITE_URL`, defaulting to the domain property.
 *
 * Usage: node scripts/collect-search-console.mjs
 */

import { createSign } from "node:crypto";
import { fileURLToPath } from "node:url";
import { append as defaultAppend } from "./metrics-store.mjs";

export const DEFAULT_SITE_URL = "sc-domain:mattbutlerengineering.com";
export const DEFAULT_TOP_N = 25;
/** Search Console data lags by about two days; end the window before the gap. */
const LAG_DAYS = 3;
const WINDOW_DAYS = 28;
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

const stats = (r) => ({
  clicks: r.clicks,
  impressions: r.impressions,
  ctr: r.ctr,
  position: r.position,
});

/**
 * @param {{ site: string, now: Date, daily: object[], pages: object[], queries: object[], indexCoverage: object, dataWindow: object }} input
 */
export function buildSearchConsoleRow({
  site,
  now,
  daily,
  pages,
  queries,
  indexCoverage,
  dataWindow,
}) {
  return {
    collected_at: now.toISOString(),
    site,
    data_window: dataWindow,
    daily: daily.map((r) => ({ date: r.keys[0], ...stats(r) })),
    top_pages: pages.map((r) => ({ page: r.keys[0], ...stats(r) })),
    top_queries: queries.map((r) => ({ query: r.keys[0], ...stats(r) })),
    index_coverage: indexCoverage,
  };
}

/**
 * Summarize URL Inspection results for Search Analytics' top-page sample.
 * This is explicitly a sample, not a whole-site indexed-page count: Google
 * deprecated `sitemaps[].contents[].indexed` and the inspection API accepts one
 * known URL per request.
 *
 * @param {{ page: string, inspectionResult?: object, indexStatusResult?: object }[]} inspections
 */
export function summarizeIndexCoverage(inspections, sampledAt) {
  const pages = inspections.map(({ page, ...result }) => {
    const response = result.inspectionResult ?? result;
    const status = response.indexStatusResult ?? response.inspectionResult?.indexStatusResult;
    if (!status || typeof status.verdict !== "string") {
      throw new Error(`Search Console returned no index status for ${page}`);
    }
    return {
      page,
      verdict: status.verdict,
      coverage_state: status.coverageState ?? null,
      page_fetch_state: status.pageFetchState ?? null,
      indexing_state: status.indexingState ?? null,
    };
  });
  const errorPages = pages.filter((page) => page.verdict === "FAIL");
  return {
    sampled_at: sampledAt.toISOString(),
    sampled_url_count: pages.length,
    indexed_url_count: pages.filter((page) => page.verdict === "PASS").length,
    error_url_count: errorPages.length,
    excluded_url_count: pages.filter((page) => page.verdict === "NEUTRAL").length,
    error_pages: errorPages,
  };
}

const isoDay = (d) => d.toISOString().slice(0, 10);

/**
 * @param {{
 *   env?: Record<string, string|undefined>,
 *   client?: {
 *     query: (q: object) => Promise<{ rows?: object[] }>;
 *     inspect: (q: object) => Promise<object>;
 *   },
 *   append?: (name: string, row: object) => unknown,
 *   now?: Date,
 *   topN?: number,
 * }} [opts]
 */
export async function collectSearchConsole({
  env = process.env,
  client,
  append = defaultAppend,
  now = new Date(),
  topN = DEFAULT_TOP_N,
} = {}) {
  const credential = env.GSC_SERVICE_ACCOUNT_JSON;
  if (!credential) {
    return { skipped: true, reason: "GSC_SERVICE_ACCOUNT_JSON not set" };
  }
  const site = env.GSC_SITE_URL || DEFAULT_SITE_URL;
  const api = client ?? createClient(credential);
  const endDate = isoDay(new Date(now.getTime() - LAG_DAYS * 86_400_000));
  const startDate = isoDay(new Date(now.getTime() - (LAG_DAYS + WINDOW_DAYS) * 86_400_000));
  const run = async (dimension, rowLimit) => {
    const res = await api.query({
      siteUrl: site,
      startDate,
      endDate,
      dimensions: [dimension],
      rowLimit,
    });
    return res?.rows ?? [];
  };

  const [daily, pages, queries] = await Promise.all([
    run("date", WINDOW_DAYS + 1),
    run("page", topN),
    run("query", topN),
  ]);
  if (daily.length === 0) {
    throw new Error(
      `Search Console returned an empty response for ${site} (${startDate}..${endDate}); refusing to record zeros`
    );
  }
  const inspections = [];
  for (const row of pages) {
    const page = row.keys?.[0];
    if (typeof page !== "string" || page.length === 0) {
      throw new Error("Search Console returned a page row without a URL");
    }
    inspections.push({
      page,
      inspectionResult: await api.inspect({ inspectionUrl: page, siteUrl: site }),
    });
  }
  const indexCoverage = summarizeIndexCoverage(inspections, now);
  const row = buildSearchConsoleRow({
    site,
    now,
    daily,
    pages,
    queries,
    indexCoverage,
    dataWindow: { start_date: startDate, end_date: endDate },
  });
  append("search-console", row);
  return { skipped: false, row };
}

const b64url = (v) =>
  Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");

/**
 * Google's own reason for a failed call, from the response body: the API
 * shape (`error.status`/`error.message`) or the OAuth shape
 * (`error`/`error_description`). Only those fields, never the request, so
 * no credential or token can reach the log (#11740). "" when unparseable.
 */
export async function googleErrorReason(res) {
  try {
    const body = JSON.parse(await res.text());
    const { error } = body;
    const [code, message] =
      typeof error === "string" ? [error, body.error_description] : [error?.status, error?.message];
    return [code, message].filter(Boolean).join(": ");
  } catch {
    return "";
  }
}

/** Real client: service-account JWT exchange, then Search Analytics queries. */
function createClient(credentialJson) {
  const key = JSON.parse(credentialJson);
  let token;
  const getToken = async () => {
    if (token) return token;
    const iat = Math.floor(Date.now() / 1000);
    const unsigned = `${b64url({ alg: "RS256", typ: "JWT" })}.${b64url({
      iss: key.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat,
      exp: iat + 3600,
    })}`;
    const sig = createSign("RSA-SHA256").update(unsigned).sign(key.private_key, "base64url");
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${unsigned}.${sig}`,
      }),
    });
    if (!res.ok) {
      const why = await googleErrorReason(res);
      throw new Error(`Search Console auth failed: HTTP ${res.status}${why ? ` (${why})` : ""}`);
    }
    token = (await res.json()).access_token;
    return token;
  };
  return {
    async query({ siteUrl, ...body }) {
      const res = await fetch(
        `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${await getToken()}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) {
        const why = await googleErrorReason(res);
        throw new Error(`Search Console query failed: HTTP ${res.status}${why ? ` (${why})` : ""}`);
      }
      return res.json();
    },
    async inspect({ inspectionUrl, siteUrl }) {
      const res = await fetch(
        "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${await getToken()}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ inspectionUrl, siteUrl, languageCode: "en-US" }),
        }
      );
      if (!res.ok) {
        const why = await googleErrorReason(res);
        throw new Error(
          `Search Console URL Inspection failed: HTTP ${res.status}${why ? ` (${why})` : ""}`
        );
      }
      return res.json();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  collectSearchConsole()
    .then((r) => {
      process.stdout.write(
        r.skipped
          ? `[search-console] skipped: ${r.reason}\n`
          : `[search-console] recorded ${r.row.daily.length} days for ${r.row.site}\n`
      );
    })
    .catch((err) => {
      process.stderr.write(`[search-console] ${err.message}\n`);
      process.exit(1);
    });
}

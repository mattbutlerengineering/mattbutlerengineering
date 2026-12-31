import type { ParsedArgs } from "./rest-args.js";
import { flag, flagAll, wantsJsonField } from "./rest-args.js";
import type { RestContext } from "./rest-http.js";
import { apiRequest } from "./rest-http.js";
import { fetchAllPages } from "./rest-paginate.js";
import { buildSearchQuery } from "./rest-search.js";
import { listPrsByFilters, parseSearchFilters } from "./rest-search-filters.js";
import { currentBranch } from "./git-branch.js";
import type { RawPr, RawPrFile, RawPrCommit, RawPrReview } from "./rest-mappers.js";
import { mapPr, mapPrFile, mapPrCommit, mapPrReview } from "./rest-mappers.js";

function pullsPath(ctx: RestContext): string {
  return `/repos/${ctx.owner}/${ctx.repo}/pulls`;
}

function prNumberOf(item: unknown): number {
  return (item as { number: number }).number;
}

/**
 * All of a PR's commits, shaped like `gh pr view --json commits` rather than
 * left as raw REST objects — see {@link mapPrCommit} and #4706.
 */
function fetchCommits(ctx: RestContext, number: number): Record<string, unknown>[] {
  const raw = fetchAllPages(ctx, `${pullsPath(ctx)}/${number}/commits`, 100);
  return (raw as RawPrCommit[]).map(mapPrCommit);
}

/**
 * Adds accurate `additions`/`deletions`/`commits` to a mapped PR. The bulk
 * list endpoint omits these (they're single-PR-detail-only fields), so this
 * costs one extra request per matched PR — only paid when a caller actually
 * asks for one of these fields (queueEfficiency's first-pass-success-rate
 * calculation is the reason this exists: without it every REST-sourced PR
 * would default to `commitCount: 1` and silently misreport the metric).
 */
function enrichPrStats(
  ctx: RestContext,
  number: number,
  mapped: Record<string, unknown>,
  wantsCommits: boolean
): Record<string, unknown> {
  const { json } = apiRequest(ctx, "GET", `${pullsPath(ctx)}/${number}`);
  const detail = json as RawPr;
  const withStats = { ...mapped, additions: detail.additions, deletions: detail.deletions };
  if (!wantsCommits) return withStats;

  return { ...withStats, commits: fetchCommits(ctx, number) };
}

export function prList(ctx: RestContext, parsed: ParsedArgs): unknown[] {
  const limit = Number(flag(parsed, "limit") ?? "30");
  const search = flag(parsed, "search");
  const wantsCommits = wantsJsonField(parsed, "commits");
  const wantsStats =
    wantsCommits || wantsJsonField(parsed, "additions") || wantsJsonField(parsed, "deletions");

  let items: unknown[];
  let searchedViaApi = false;
  const filters = search === undefined ? null : parseSearchFilters(search, parsed);
  if (search !== undefined && filters) {
    // Prefer repo-scoped endpoints: CCR sessions block the Search API (#6445).
    items = listPrsByFilters(ctx, parsed, filters, limit);
  } else if (search !== undefined) {
    searchedViaApi = true;
    const query = buildSearchQuery(ctx, "pr", parsed, search);
    items = fetchAllPages(ctx, `/search/issues?q=${encodeURIComponent(query)}`, limit, "items");
  } else {
    const params = new URLSearchParams({ state: flag(parsed, "state") ?? "open" });
    const head = flag(parsed, "head");
    if (head) params.set("head", `${ctx.owner}:${head}`);
    items = fetchAllPages(ctx, `${pullsPath(ctx)}?${params}`, limit);
  }

  const mapped = (items as RawPr[]).map(mapPr);
  if (searchedViaApi && wantsJsonField(parsed, "headRefName")) {
    // Search API items carry no `head`; one detail request per PR fills it in (#15289).
    mapped.forEach((pr, i) => {
      if (pr.headRefName !== undefined) return;
      const { json } = apiRequest(ctx, "GET", `${pullsPath(ctx)}/${prNumberOf(items[i])}`);
      pr.headRefName = (json as RawPr).head?.ref;
    });
  }
  if (!wantsStats) return mapped;

  return mapped.map((pr, i) => enrichPrStats(ctx, prNumberOf(items[i]), pr, wantsCommits));
}

export function prView(ctx: RestContext, number: number, parsed: ParsedArgs): unknown {
  const { json } = apiRequest(ctx, "GET", `${pullsPath(ctx)}/${number}`);
  let mapped = mapPr(json as RawPr);

  if (wantsJsonField(parsed, "files")) {
    const files = fetchAllPages(ctx, `${pullsPath(ctx)}/${number}/files`, 100);
    mapped = { ...mapped, files: (files as RawPrFile[]).map(mapPrFile) };
  }
  if (wantsJsonField(parsed, "commits")) {
    mapped = { ...mapped, commits: fetchCommits(ctx, number) };
  }
  if (wantsJsonField(parsed, "reviews")) {
    const reviews = fetchAllPages(ctx, `${pullsPath(ctx)}/${number}/reviews`, 100);
    mapped = { ...mapped, reviews: (reviews as RawPrReview[]).map(mapPrReview) };
  }

  return mapped;
}

/** Repo's default branch — `gh pr create`'s implicit `--base` default. */
function resolveDefaultBranch(ctx: RestContext): string {
  const { json } = apiRequest(ctx, "GET", `/repos/${ctx.owner}/${ctx.repo}`);
  return (json as { default_branch: string }).default_branch;
}

export interface PrCreateOptions {
  exec?: (cmd: string, args: string[]) => string;
}

/** GitHub's 422 body for a branch that already has an open PR (no error code of its own). */
function isAlreadyExistsError(err: unknown): boolean {
  return err instanceof Error && /A pull request already exists for/i.test(err.message);
}

export function prCreate(ctx: RestContext, parsed: ParsedArgs, opts: PrCreateOptions = {}): string {
  const labels = flagAll(parsed, "label");
  const head = flag(parsed, "head") ?? currentBranch(opts.exec);
  const base = flag(parsed, "base") ?? resolveDefaultBranch(ctx);

  let created: { number: number; html_url: string };
  try {
    const { json } = apiRequest(ctx, "POST", pullsPath(ctx), {
      title: flag(parsed, "title") ?? "",
      body: flag(parsed, "body") ?? "",
      head,
      base,
      ...(flag(parsed, "draft") ? { draft: true } : {}),
    });
    created = json as { number: number; html_url: string };
  } catch (err) {
    // A prior run already pushed this branch and opened its PR (e.g. a
    // retried persist-metrics fire committing a second durable change to
    // the same day's branch, #11473) — reuse it instead of crashing after
    // the commit and push already landed.
    if (!isAlreadyExistsError(err)) throw err;
    const { json } = apiRequest(
      ctx,
      "GET",
      `${pullsPath(ctx)}?head=${encodeURIComponent(`${ctx.owner}:${head}`)}&state=open`
    );
    const match = (json as { number: number; html_url: string }[])[0];
    if (!match) throw err;
    created = match;
  }

  if (labels.length > 0) {
    apiRequest(ctx, "POST", `/repos/${ctx.owner}/${ctx.repo}/issues/${created.number}/labels`, {
      labels,
    });
  }

  return created.html_url;
}

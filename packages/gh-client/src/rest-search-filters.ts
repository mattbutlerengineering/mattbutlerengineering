import type { ParsedArgs } from "./rest-args.js";
import { flag, flagAll } from "./rest-args.js";
import type { RestContext } from "./rest-http.js";
import { apiRequest } from "./rest-http.js";
import type { RawIssue, RawPr } from "./rest-mappers.js";

/**
 * Claude Code Remote sessions block GitHub's Search API outright
 * (`GET /search/issues` -> 403 "sessions are bound to their configured
 * repositories") while repo-scoped endpoints work with the same token (#6445).
 * Every `--search` shape the sensors use is a conjunction of `label:` /
 * `created:` / `closed:` / `merged:` qualifiers (`>=day` or `day..day`), which the repo-scoped
 * list endpoints can answer with client-side filtering — so we do that and
 * only reach for the Search API for genuinely free-text terms.
 */
export interface SearchFilters {
  /** AND of OR-groups: every group must match at least one of its labels. */
  labelGroups: string[][];
  createdSince?: string;
  closedSince?: string;
  mergedSince?: string;
  /** Last day of a `day..day` range, included in it. */
  createdThrough?: string;
  closedThrough?: string;
  mergedThrough?: string;
}

// Both linear: each repeated class excludes the separator that follows it
// (`T`/`Z` for the date, `,` for the labels), so there is no ambiguous split
// to backtrack over. safe-regex flags the nested quantifier by shape alone.
// eslint-disable-next-line security/detect-unsafe-regex
const DATE_QUALIFIER = /^(created|closed|merged):>=(\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?)$/;
const DATE_RANGE_QUALIFIER = /^(created|closed|merged):(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;
// eslint-disable-next-line security/detect-unsafe-regex
const LABEL_QUALIFIER = /^label:([^\s",]+(?:,[^\s",]+)*)$/;

/**
 * Parses a `--search` term into structured filters, or `null` when it contains
 * anything that is not a plain label/date qualifier (free text, quotes,
 * `in:title`, ...) and therefore genuinely needs the Search API.
 */
export function parseSearchFilters(search: string, parsed: ParsedArgs): SearchFilters | null {
  const labelGroups: string[][] = flagAll(parsed, "label").map((label) => [label]);
  const dates: Omit<SearchFilters, "labelGroups"> = {};

  for (const token of search.split(/\s+/).filter(Boolean)) {
    const label = LABEL_QUALIFIER.exec(token);
    if (label?.[1]) {
      labelGroups.push(label[1].split(","));
      continue;
    }
    const date = DATE_QUALIFIER.exec(token);
    if (date?.[1] && date[2]) {
      dates[`${date[1] as DateField}Since`] = date[2];
      continue;
    }
    const range = DATE_RANGE_QUALIFIER.exec(token);
    if (range?.[1] && range[2] && range[3]) {
      dates[`${range[1] as DateField}Since`] = range[2];
      dates[`${range[1] as DateField}Through`] = range[3];
      continue;
    }
    return null;
  }

  return { labelGroups, ...dates };
}

type DateField = "created" | "closed" | "merged";

type Listable = (RawIssue | RawPr) & { updated_at?: string; merged_at?: string | null };

function labelNames(item: Listable): string[] {
  return (item.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));
}

function atOrAfter(value: string | null | undefined, since: string | undefined): boolean {
  if (since === undefined) return true;
  // ISO timestamps compare lexicographically against a date or timestamp prefix.
  return typeof value === "string" && value >= since;
}

function onOrBefore(value: string | null | undefined, day: string | undefined): boolean {
  if (day === undefined) return true;
  return typeof value === "string" && value.slice(0, day.length) <= day;
}

function matches(item: Listable, filters: SearchFilters): boolean {
  const names = labelNames(item);
  return (
    filters.labelGroups.every((group) => group.some((l) => names.includes(l))) &&
    atOrAfter(item.created_at, filters.createdSince) &&
    atOrAfter(item.closed_at, filters.closedSince) &&
    atOrAfter(item.merged_at, filters.mergedSince) &&
    onOrBefore(item.created_at, filters.createdThrough) &&
    onOrBefore(item.closed_at, filters.closedThrough) &&
    onOrBefore(item.merged_at, filters.mergedThrough)
  );
}

/** Newest `since` across date filters: a match can never be updated before it. */
function updatedCutoff(filters: SearchFilters): string | undefined {
  const sinces = [filters.createdSince, filters.closedSince, filters.mergedSince].filter(
    (v): v is string => v !== undefined
  );
  return sinces.length > 0 ? sinces.reduce((a, b) => (a > b ? a : b)) : undefined;
}

/**
 * Requests `paginate` will spend on one call, across every re-read pass.
 * A quiet list finishes in a handful; this only bounds the pathological case
 * below, and is never hit by a well-formed window.
 */
const MAX_REQUESTS = 200;

/**
 * `paginate` spent `MAX_REQUESTS` before the scan reached its natural end, so
 * any rows it holds are a partial window. Returning them would look like a
 * short, trustworthy count to callers that compare `rows.length` against a
 * limit (#15691).
 */
export class PaginationBudgetExceededError extends Error {
  constructor(path: string) {
    super(`pagination budget of ${MAX_REQUESTS} requests exhausted scanning ${path}`);
    this.name = "PaginationBudgetExceededError";
  }
}

/**
 * Matching items, each once, newest update first. The list is live: an item
 * updated between two requests moves to the top, so the next page repeats a
 * row and the moved one was never read. Once past the first page, the top is
 * read again until it reaches what the first request already saw — or until
 * `MAX_REQUESTS` is spent, because on a repo under constant automation
 * activity the top never stops moving and that convergence can never be
 * reached (#15690 — this looped forever, never returning, on every run).
 */
/**
 * `sort=created` when only `created:` is bounded: `created_at` is immutable, so
 * old issues/PRs touched by recent comments or labels never pollute the scan
 * (#15692). Otherwise `sort=updated` is required because `closed_at`/`merged_at`
 * only imply `updated_at >= cutoff`.
 */
function sortMode(filters: SearchFilters): "created" | "updated" {
  return filters.createdSince !== undefined &&
    filters.closedSince === undefined &&
    filters.mergedSince === undefined
    ? "created"
    : "updated";
}

function paginate(
  ctx: RestContext,
  path: string,
  params: URLSearchParams,
  filters: SearchFilters,
  limit: number,
  skip: (item: Listable) => boolean,
  sort: "created" | "updated"
): Listable[] {
  const cutoff = sort === "created" ? filters.createdSince : updatedCutoff(filters);
  const stampOf = (item: Listable) => (sort === "created" ? item.created_at : item.updated_at);
  const results = new Map<number, Listable>();
  const perPage = 100;
  let requests = 0;

  /** Reads pages from the top; stops at the end, at `limit`, before `oldest`, or at the request budget. */
  const readBackTo = (oldest: string | undefined) => {
    let newest: string | undefined;
    let page = 0;
    for (let exhausted = false; !exhausted && results.size < limit && requests < MAX_REQUESTS;) {
      page++;
      requests++;
      const query = new URLSearchParams(params);
      query.set("per_page", String(perPage));
      query.set("page", String(page));
      const { json } = apiRequest(ctx, "GET", `${path}?${query}`);
      const items = Array.isArray(json) ? (json as Listable[]) : [];
      newest ??= items[0] ? stampOf(items[0]) : undefined;

      exhausted = items.length < perPage;
      for (const item of items) {
        // Sorted desc by `sort`: once past `oldest` nothing later can match.
        if (oldest !== undefined && (stampOf(item) ?? "") < oldest) {
          exhausted = true;
          break;
        }
        if (!skip(item) && matches(item, filters)) results.set(item.number, item);
      }
    }
    return { newest, pages: page };
  };

  let read = readBackTo(cutoff);
  let seen: string | undefined;
  while (
    read.pages > 1 &&
    read.newest !== seen &&
    results.size < limit &&
    requests < MAX_REQUESTS
  ) {
    seen = read.newest;
    read = readBackTo(seen);
  }
  const converged = read.pages <= 1 || read.newest === seen;
  if (!converged && results.size < limit && requests >= MAX_REQUESTS) {
    throw new PaginationBudgetExceededError(path);
  }
  return [...results.values()].slice(0, limit);
}

/** One request-set per member of the first OR-group (labels= is AND-only). */
function labelParamSets(filters: SearchFilters): (string | undefined)[] {
  const singles = filters.labelGroups.filter((g) => g.length === 1).map((g) => g[0]);
  const orGroup = filters.labelGroups.find((g) => g.length > 1);
  if (!orGroup) return [singles.length > 0 ? singles.join(",") : undefined];
  return orGroup.map((member) => [...singles, member].join(","));
}

function listFiltered(
  ctx: RestContext,
  path: string,
  state: string,
  filters: SearchFilters,
  limit: number,
  skip: (item: Listable) => boolean,
  serverSideLabels = true
): Listable[] {
  const seen = new Set<number>();
  const merged: Listable[] = [];
  const sort = sortMode(filters);
  const cutoff = sort === "updated" ? updatedCutoff(filters) : undefined;
  const since =
    serverSideLabels && cutoff !== undefined
      ? cutoff.includes("T")
        ? cutoff
        : `${cutoff}T00:00:00Z`
      : undefined;
  for (const labels of serverSideLabels ? labelParamSets(filters) : [undefined]) {
    const params = new URLSearchParams({ state, sort, direction: "desc" });
    if (since) params.set("since", since);
    if (labels) params.set("labels", labels);
    for (const item of paginate(ctx, path, params, filters, limit, skip, sort)) {
      if (!seen.has(item.number)) {
        seen.add(item.number);
        merged.push(item);
      }
    }
  }
  // Newest first across members, so one large member cannot crowd out the rest.
  const byUpdatedDesc = [...merged].sort((a, b) =>
    (b.updated_at ?? "").localeCompare(a.updated_at ?? "")
  );
  return byUpdatedDesc.slice(0, limit);
}

export function listIssuesByFilters(
  ctx: RestContext,
  parsed: ParsedArgs,
  filters: SearchFilters,
  limit: number
): RawIssue[] {
  const state = flag(parsed, "state") ?? "all";
  const path = `/repos/${ctx.owner}/${ctx.repo}/issues`;
  return listFiltered(ctx, path, state, filters, limit, (i) => "pull_request" in i);
}

export function listPrsByFilters(
  ctx: RestContext,
  parsed: ParsedArgs,
  filters: SearchFilters,
  limit: number
): RawPr[] {
  const requested = flag(parsed, "state") ?? "all";
  // `merged:` implies closed, and the pulls endpoint has no "merged" state.
  const state = filters.mergedSince !== undefined || requested === "merged" ? "closed" : requested;
  const path = `/repos/${ctx.owner}/${ctx.repo}/pulls`;
  // /pulls has no `labels` param: one unlabelled request set, labels filtered client-side.
  return listFiltered(ctx, path, state, filters, limit, () => false, false);
}

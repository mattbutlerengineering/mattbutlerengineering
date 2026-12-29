import { useQuery, type Query, type UseQueryOptions } from "@tanstack/react-query";
import type { AnyEndpointDefinition, EndpointInput, EndpointSuccess } from "@mbe/types";
import type { ApiClient } from "@mbe/api-client";
import { useApiClient } from "./useApiClient.js";

/* ── Types ───────────────────────────────────────────── */

export interface QueryHookResult<TData> {
  data: TData | undefined;
  isLoading: boolean;
  error: Error | null;
  /** True while `data` is the previous key's, kept by `keepPreviousData` until this key lands. */
  isPlaceholderData?: boolean;
  /** Resolves when the refetch settles; `error` is null on success (so a Retry handler can speak). */
  refetch: () => Promise<{ error: Error | null }>;
}

export interface CreateQueryHookOptions<TData, TParams = undefined, TResult = TData> {
  /** Base query key string */
  key: string;
  /** Fetcher function — receives params and api client, returns TData */
  fetcher: (params: TParams | undefined, api: ReturnType<typeof useApiClient>) => Promise<TData>;
  /**
   * Optional predicate to derive the `enabled` flag from params.
   * When omitted, the hook is always enabled unless params.enabled === false.
   */
  getEnabled?: (params: (TParams & { enabled?: boolean }) | undefined) => boolean;
  /**
   * Optional transform applied to query.data before returning.
   * Use this to coalesce undefined → null, or extract a nested field.
   */
  select?: (data: TData | undefined) => TResult;
  /** Keep the previous key's data on screen while a new key loads (TanStack `keepPreviousData`). */
  keepPreviousData?: boolean;
  /** Reads again this often (ms) while mounted and the tab is visible; for data with no live event. */
  refetchInterval?: number;
}

/**
 * Factory that collapses the ~15-line repeated useQuery wrapper pattern
 * into a single declaration per domain hook.
 *
 * Key derivation: [key, params] (params undefined when not provided)
 * Error mapping: query.error ?? null
 * Enabled gating: getEnabled predicate OR params.enabled flag
 * Data transform: optional select function
 */
export function createQueryHook<TData, TParams = undefined, TResult = TData>(
  options: CreateQueryHookOptions<TData, TParams, TResult>
): (params?: (TParams & { enabled?: boolean }) | undefined) => QueryHookResult<TResult> {
  const {
    key,
    fetcher,
    getEnabled,
    select,
    keepPreviousData: keepPrevious,
    refetchInterval,
  } = options;

  return function useQueryHook(
    params?: (TParams & { enabled?: boolean }) | undefined
  ): QueryHookResult<TResult> {
    const api = useApiClient();

    const enabled = resolveEnabled(params, getEnabled);
    const queryParams = stripEnabled(params);

    // Overload resolution can't rule out TData itself being a function, so the plain object
    // literal is ambiguous against useQuery's overloads; asserting the one options shape we
    // mean sidesteps that, same as TanStack's own generic-wrapper examples.
    const queryOptions = {
      queryKey: buildQueryKey(key, params),
      queryFn: () => fetcher(queryParams as TParams | undefined, api),
      enabled,
      ...(refetchInterval !== undefined ? { refetchInterval } : {}),
      ...(keepPrevious
        ? { placeholderData: placeholderDataScopedToVenue<TData>(queryParams) }
        : {}),
    } as UseQueryOptions<TData, Error, TData, readonly unknown[]>;

    const read = useQuery(queryOptions);
    // The previous key's rows stand in only while the new ones are on their way; with no
    // connection they are not, and would pass for the answer.
    const query = read.isPaused && read.isPlaceholderData ? { ...read, data: undefined } : read;

    const data = select !== undefined ? select(query.data) : (query.data as unknown as TResult);

    return {
      data,
      isLoading: query.isLoading,
      error: readError(query),
      isPlaceholderData: query.isPlaceholderData,
      refetch: query.refetch,
    };
  };
}

/** `TypeError`, as fetch throws it, so `describeApiError` gives it the "network" sentence. */
const NO_CONNECTION = new TypeError("No network connection");

/**
 * Why a read has nothing to show, or null. Without a connection TanStack pauses a read instead of
 * failing it: not loading, no error, no data. Screens drew that as "nothing here" and the offline
 * copy never showed (#14688). The read still carries on by itself once the connection is back.
 */
export function readError(query: {
  data: unknown;
  error: Error | null;
  isPaused: boolean;
  failureReason: Error | null;
}): Error | null {
  if (query.error) return query.error;
  return query.isPaused && query.data === undefined ? (query.failureReason ?? NO_CONNECTION) : null;
}

/**
 * The single owner of query-key shape for hooks built by createQueryHook:
 * `[key, params]` with `enabled` stripped, or `[key]` when no params remain.
 * Mutations that invalidate one parameterized entry must build the key here
 * too, so the invalidation can never drift from the cached key.
 */
export function buildQueryKey<TParams>(
  key: string,
  params?: (TParams & { enabled?: boolean }) | undefined
): readonly unknown[] {
  const queryParams = stripEnabled(params);
  return queryParams !== undefined ? [key, queryParams] : [key];
}

/**
 * Deterministic React Query key derived from an endpoint definition:
 * `[method, path, input]` (or `[method, path]` when `input` is omitted).
 */
export function endpointQueryKey<D extends AnyEndpointDefinition>(
  def: D,
  input?: EndpointInput<D>
): readonly unknown[] {
  return input !== undefined ? [def.method, def.path, input] : [def.method, def.path];
}

/**
 * Builds typed React Query options directly from an `EndpointDefinition` and
 * `ApiClient.call`, inferring `EndpointSuccess<D>` with zero hand-written
 * keys or fetcher wrappers.
 */
export function endpointQueryOptions<D extends AnyEndpointDefinition>(
  api: Pick<ApiClient, "call">,
  def: D,
  input: EndpointInput<D>
): {
  queryKey: readonly unknown[];
  queryFn: () => Promise<EndpointSuccess<D>>;
} {
  return {
    queryKey: endpointQueryKey(def, input),
    queryFn: () => api.call(def, input),
  };
}

/* ── Private helpers ─────────────────────────────────── */

/**
 * `keepPreviousData` as `placeholderData`, but scoped to `venueId`: every hook built
 * here that varies by venue also carries other params (page, query, date) in the same
 * key, so a plain `keepPreviousData` would carry one venue's rows onto another venue's
 * query while it loads — a cross-tenant flash, not just a stale page. Guard it instead
 * of using TanStack's `keepPreviousData` export directly.
 */
function placeholderDataScopedToVenue<TData>(
  queryParams: unknown
): (
  previousData: TData | undefined,
  previousQuery: Pick<Query, "queryKey"> | undefined
) => TData | undefined {
  return (previousData, previousQuery) => {
    if (previousQuery === undefined) return undefined;
    const previousVenueId = venueIdOf(previousQuery.queryKey[1]);
    if (previousVenueId !== undefined && previousVenueId !== venueIdOf(queryParams)) {
      return undefined;
    }
    return previousData;
  };
}

function venueIdOf(params: unknown): unknown {
  if (params !== null && typeof params === "object" && "venueId" in params) {
    return (params as { venueId?: unknown }).venueId;
  }
  return undefined;
}

function resolveEnabled<TParams>(
  params: (TParams & { enabled?: boolean }) | undefined,
  getEnabled: ((p: (TParams & { enabled?: boolean }) | undefined) => boolean) | undefined
): boolean {
  if (getEnabled !== undefined) {
    // Custom predicate takes priority — but still respect explicit enabled: false
    if (params !== null && typeof params === "object" && "enabled" in params) {
      const explicit = (params as { enabled?: boolean }).enabled;
      if (explicit === false) return false;
    }
    return getEnabled(params);
  }
  if (params !== null && typeof params === "object" && "enabled" in params) {
    const explicit = (params as { enabled?: boolean }).enabled;
    if (explicit === false) return false;
  }
  return true;
}

function stripEnabled<TParams>(
  params: (TParams & { enabled?: boolean }) | undefined
): TParams | undefined {
  if (params === undefined || params === null) return undefined;
  if (typeof params !== "object") return params as unknown as TParams;
  const { enabled: _enabled, ...rest } = params as Record<string, unknown> & {
    enabled?: boolean;
  };
  // If rest is empty (only key was 'enabled'), return undefined so key stays [key]
  if (Object.keys(rest).length === 0) return undefined;
  return rest as unknown as TParams;
}

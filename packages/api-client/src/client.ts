import { anySignal } from "./any-signal.js";
import type {
  AnyEndpointDefinition,
  EndpointInput,
  EndpointSuccess,
  ProblemDetails,
} from "@mbe/types";
import { z } from "zod";
import { retry } from "./retry.js";
import { parseProblemDetails } from "./problem-details.js";

/**
 * Describes the value types accepted in a query-params object.
 * undefined and null values are omitted; all others are stringified.
 */
export type QueryParams = Record<string, string | number | boolean | undefined | null>;

export function buildQueryString(params: QueryParams): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Methods that always carry a JSON body (Fastify rejects an empty one, #4826). */
const BODY_METHODS = new Set(["POST", "PATCH", "PUT"]);

/** Replace each `:param` segment with its URL-encoded value. */
function interpolatePath(path: string, params: Record<string, unknown> | undefined): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, (_segment, name: string) =>
    encodeURIComponent(String(params?.[name]))
  );
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  return Object.keys(headers).some((key) => key.toLowerCase() === name);
}

/**
 * A definition's declared headers minus any name (case-insensitive) a
 * higher-priority source already sets: the client's `defaultHeaders`, the
 * per-call `override.headers`, and — when the client attaches its own token —
 * `authorization`. Declared headers fill gaps; they never override.
 */
function declaredHeaders(
  declared: Record<string, string | undefined> | undefined,
  outranking: Record<string, string>,
  clientAttachesToken: boolean
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(declared ?? {}).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        !hasHeader(outranking, entry[0].toLowerCase()) &&
        !(clientAttachesToken && entry[0].toLowerCase() === "authorization")
    )
  );
}

/** The single 2xx body schema of a definition (`undefined` for a body-less 204). */
function successBodySchema(def: AnyEndpointDefinition): z.ZodType | undefined {
  for (const [status, response] of Object.entries(def.responses)) {
    const code = Number(status);
    if (code >= 200 && code < 300 && "body" in response) return response.body ?? undefined;
  }
  return undefined;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 1_000;

const RETRYABLE_STATUS_CODES = new Set([502, 503, 504]);

/**
 * Methods safe to replay automatically: no side effects (GET/HEAD) or
 * naturally idempotent (PUT replaces, DELETE removes). POST and PATCH are
 * excluded — a replay after an origin-side commit (e.g. a gateway timeout
 * that fires after the request already succeeded) would duplicate the
 * side effect (e.g. a reservation, hold, or deposit charge).
 */
const SAFE_RETRY_METHODS = new Set(["GET", "HEAD", "PUT", "DELETE"]);

export interface ClientConfig {
  baseUrl: string;
  getAccessToken?: () => string | null | Promise<string | null>;
  /**
   * Fetch a fresh access token, bypassing any cached one. Called at most once
   * per request, and only when a request that carried the `getAccessToken`
   * token answers 401 (an expired session, #8258). A non-null result replays
   * that request exactly once with the new token; null or a throw surfaces
   * the original 401. Concurrent 401s share one refresh.
   */
  refreshAccessToken?: () => Promise<string | null>;
  timeout?: number;
  maxRetries?: number;
  onError?: (error: ApiClientError | ApiValidationError) => void;
  /** Headers sent on every call (e.g. the booking widget's `x-member-token`); per-call headers win. */
  defaultHeaders?: Record<string, string>;
}

export interface RequestOptions extends RequestInit {
  signal?: AbortSignal;
}

/**
 * Per-request overrides for retry and timeout.
 * When provided, these take precedence over the client-wide values.
 */
export interface PerRequestOptions {
  maxRetries?: number;
  timeout?: number;
  /**
   * Opt-in: allow retrying a non-idempotent method (POST/PATCH) on a
   * retryable status or network error. Only set this when the caller knows
   * the request is safe to replay (e.g. guarded by an idempotency key on
   * the origin). Has no effect on GET/HEAD/PUT/DELETE, which are already
   * retried by default. Defaults to false — POST/PATCH are never retried
   * unless explicitly opted in.
   */
  idempotentRetry?: boolean;
  /**
   * Extra headers for this call only (e.g. `x-session-id`, or a manage-token
   * `Authorization: Bearer ...`). An explicit `Authorization` here wins over
   * the client-wide `getAccessToken` token.
   */
  headers?: Record<string, string>;
  /** Return the success body as raw text (a CSV download), skipping JSON parsing and schemas. */
  asText?: boolean;
}

export class ApiClient {
  private readonly timeout: number;
  private readonly maxRetries: number;
  private refreshInFlight: Promise<string | null> | null = null;

  constructor(private config: ClientConfig) {
    this.timeout = config.timeout ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  async request<T>(
    path: string,
    options: RequestOptions = {},
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    const { baseUrl, getAccessToken } = this.config;
    const method = options.method ?? "GET";

    const headers: Record<string, string> = {
      // Only with a body: Fastify 400s an empty body under a JSON content type.
      ...(options.body != null ? { "Content-Type": "application/json" } : {}),
      ...this.config.defaultHeaders,
      ...(options.headers as Record<string, string>),
      ...override?.headers,
    };

    // Only a token this client attached is eligible for refresh-on-401 — an
    // explicit per-call Authorization (e.g. a manage token) is the caller's.
    const usesClientToken = Boolean(getAccessToken) && !hasHeader(headers, "authorization");
    const token = usesClientToken ? await getAccessToken?.() : null;

    const effectiveTimeout = override?.timeout ?? this.timeout;
    const effectiveMaxRetries = override?.maxRetries ?? this.maxRetries;
    const idempotentRetry = override?.idempotentRetry ?? false;

    const url = `${baseUrl}${path}`;
    const canRetry = SAFE_RETRY_METHODS.has(method) || idempotentRetry;
    const send = (bearer: string | null | undefined) =>
      fetchWithRetry(
        url,
        {
          ...options,
          headers: bearer ? { ...headers, Authorization: `Bearer ${bearer}` } : headers,
          signal: createCombinedSignal(effectiveTimeout, options.signal),
        },
        canRetry ? effectiveMaxRetries : 0
      );

    let response = await send(token);

    // A 401 is the origin refusing the bearer before running the handler, so
    // replaying once — even a POST/PATCH — cannot duplicate a side effect.
    if (response.status === 401 && token) {
      const freshToken = await this.refreshToken();
      if (freshToken) {
        await response.body?.cancel().catch(() => undefined);
        response = await send(freshToken);
      }
    }

    if (!response.ok) {
      const raw = await response.json().catch(() => null);
      const problemDetails = parseProblemDetails(raw, response.status);
      const clientError = new ApiClientError(problemDetails, method, path);
      this.config.onError?.(clientError);
      throw clientError;
    }

    if (response.status === 204) {
      return undefined as T;
    }

    if (override?.asText) {
      return (await response.text()) as T;
    }

    const data = await response.json();

    if (schema) {
      const result = schema.safeParse(data);
      if (!result.success) {
        const validationError = new ApiValidationError(result.error, method, path);
        this.config.onError?.(validationError);
        throw validationError;
      }
      return result.data;
    }

    return data as T;
  }

  /** One shared refresh for concurrent 401s; null when unavailable or failed. */
  private refreshToken(): Promise<string | null> {
    const { refreshAccessToken } = this.config;
    if (!refreshAccessToken) return Promise.resolve(null);
    this.refreshInFlight ??= refreshAccessToken()
      .catch(() => null)
      .finally(() => {
        this.refreshInFlight = null;
      });
    return this.refreshInFlight;
  }

  /**
   * Execute one endpoint definition (`@mbe/types` `defineEndpoint`):
   * interpolates `:params` (URL-encoded), appends `query` via
   * {@link buildQueryString}, serializes a declared `body` on any method
   * (`{}` for a body-less POST/PATCH/PUT), takes the method — and therefore the retry policy —
   * from the definition, and validates the success body with the
   * definition's own schema. Returns the full wire body (no `.data` unwrap);
   * `undefined` for a 204. Declared `headers` are sent too, but never
   * override `defaultHeaders`, per-call `override.headers` or the client's
   * own `Authorization` token.
   */
  call<D extends AnyEndpointDefinition>(
    def: D,
    input: EndpointInput<D>,
    override?: PerRequestOptions
  ): Promise<EndpointSuccess<D>> {
    const { params, query, body, headers } = input as {
      params?: Record<string, unknown>;
      query?: QueryParams;
      body?: unknown;
      headers?: Record<string, string | undefined>;
    };
    const path = `${interpolatePath(def.path, params)}${query ? buildQueryString(query) : ""}`;
    // A declared body is sent on any method (a DELETE can carry one); a
    // body-less POST/PATCH/PUT still sends `{}`.
    const base: RequestOptions = def.body
      ? { method: def.method, body: JSON.stringify(body) }
      : BODY_METHODS.has(def.method)
        ? { method: def.method, body: "{}" }
        : { method: def.method };
    const extra = declaredHeaders(
      headers,
      { ...this.config.defaultHeaders, ...override?.headers },
      Boolean(this.config.getAccessToken)
    );
    const options: RequestOptions =
      Object.keys(extra).length > 0 ? { ...base, headers: extra } : base;
    return this.request(
      path,
      options,
      successBodySchema(def) as z.ZodSchema<EndpointSuccess<D>> | undefined,
      override
    );
  }

  get<T>(
    path: string,
    params?: QueryParams,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    const query = params ? buildQueryString(params) : "";
    return this.request<T>(`${path}${query}`, { method: "GET" }, schema, override);
  }

  post<T>(
    path: string,
    body: unknown,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    return this.request<T>(
      path,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
      schema,
      override
    );
  }

  patch<T>(
    path: string,
    body: unknown,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    return this.request<T>(
      path,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
      schema,
      override
    );
  }

  put<T>(
    path: string,
    body: unknown,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    return this.request<T>(
      path,
      {
        method: "PUT",
        body: JSON.stringify(body),
      },
      schema,
      override
    );
  }

  delete(path: string, override?: PerRequestOptions): Promise<void> {
    return this.request<void>(path, { method: "DELETE" }, undefined, override);
  }

  /**
   * GET + unwrap `.data` from ApiResponse envelope.
   * Use for single-resource endpoints that return `{ data: T }`.
   * Pass a Zod schema to validate the unwrapped value at runtime.
   */
  async getOne<T>(
    path: string,
    params?: QueryParams,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    const envelopeSchema = schema ? z.object({ data: schema }) : undefined;
    const response = await this.get<{ data: T }>(path, params, envelopeSchema, override);
    return response.data;
  }

  /**
   * POST + unwrap `.data` from ApiResponse envelope.
   * Use for create endpoints that return `{ data: T }`.
   * Pass a Zod schema to validate the unwrapped value at runtime.
   */
  async postOne<T>(
    path: string,
    body: unknown,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    const envelopeSchema = schema ? z.object({ data: schema }) : undefined;
    const response = await this.post<{ data: T }>(path, body, envelopeSchema, override);
    return response.data;
  }

  /**
   * PATCH + unwrap `.data` from ApiResponse envelope.
   * Use for update endpoints that return `{ data: T }`.
   * Pass a Zod schema to validate the unwrapped value at runtime.
   */
  async patchOne<T>(
    path: string,
    body: unknown,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    const envelopeSchema = schema ? z.object({ data: schema }) : undefined;
    const response = await this.patch<{ data: T }>(path, body, envelopeSchema, override);
    return response.data;
  }

  /**
   * PUT + unwrap `.data` from ApiResponse envelope.
   * Use for state-transition endpoints (e.g. seat/cancel/expire) that return `{ data: T }`.
   * Pass a Zod schema to validate the unwrapped value at runtime.
   */
  async putOne<T>(
    path: string,
    body: unknown,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    const envelopeSchema = schema ? z.object({ data: schema }) : undefined;
    const response = await this.put<{ data: T }>(path, body, envelopeSchema, override);
    return response.data;
  }

  /**
   * DELETE + unwrap `.data` from ApiResponse envelope.
   * Use for delete endpoints that return the affected resource as `{ data: T }`
   * (e.g. a soft-delete/cancel that hands back the updated resource).
   * Pass a Zod schema to validate the unwrapped value at runtime.
   */
  async deleteOne<T>(
    path: string,
    schema?: z.ZodSchema<T>,
    override?: PerRequestOptions
  ): Promise<T> {
    const envelopeSchema = schema ? z.object({ data: schema }) : undefined;
    const response = await this.request<{ data: T }>(
      path,
      { method: "DELETE" },
      envelopeSchema,
      override
    );
    return response.data;
  }
}

/**
 * Error categories callers can switch on instead of raw status codes.
 */
export type ErrorCategory =
  | "badRequest"
  | "unauthorized"
  | "forbidden"
  | "notFound"
  | "conflict"
  | "validationError"
  | "rateLimited"
  | "serverError"
  | "unknown";

function categorizeStatus(code: number): ErrorCategory {
  switch (code) {
    case 400:
      return "badRequest";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "notFound";
    case 409:
      return "conflict";
    case 422:
      return "validationError";
    case 429:
      return "rateLimited";
    default:
      if (code >= 500) return "serverError";
      return "unknown";
  }
}

export class ApiClientError extends Error {
  /**
   * RFC 7807 ProblemDetails — the sole error representation.
   * Always present: synthesized defensively for non-7807 response bodies.
   */
  readonly problemDetails: ProblemDetails;

  constructor(
    problemDetails: ProblemDetails,
    public method?: string,
    public path?: string
  ) {
    const prefix = method && path ? `${method} ${path} failed: ` : "";
    super(`${prefix}${problemDetails.status} ${problemDetails.detail}`);
    this.name = "ApiClientError";
    this.problemDetails = problemDetails;
  }

  /** HTTP status code, derived from the ProblemDetails shape. */
  get statusCode(): number {
    return this.problemDetails.status;
  }

  /**
   * Semantic error category derived from HTTP status code.
   * Callers can switch on this instead of raw status codes.
   */
  get category(): ErrorCategory {
    return categorizeStatus(this.statusCode);
  }
}

/** Path without query string or fragment so capability tokens never leak into error messages. */
function pathOnly(path: string): string {
  return path.split(/[?#]/)[0] ?? "";
}

export class ApiValidationError extends Error {
  override readonly name = "ApiValidationError" as const;

  constructor(
    public error: z.ZodError,
    public method?: string,
    public path?: string
  ) {
    const safePath = path ? pathOnly(path) : "";
    const prefix = method && safePath ? `${method} ${safePath} failed validation: ` : "";
    super(`${prefix}${error.message}`);
  }
}

/**
 * Creates an AbortSignal that fires when either the timeout expires
 * or the caller-provided signal aborts (whichever comes first).
 */
function createCombinedSignal(timeoutMs: number, callerSignal?: AbortSignal | null): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);

  if (!callerSignal) {
    return timeoutSignal;
  }

  return anySignal([timeoutSignal, callerSignal]);
}

/**
 * Wraps fetch with retry logic for transient failures.
 * Retries on network errors (TypeError) and 502/503/504 status codes.
 */
async function fetchWithRetry(
  url: string,
  options: RequestInit,
  maxRetries: number
): Promise<Response> {
  let attempt = 0;
  return retry(
    async () => {
      const response = await fetch(url, options);
      if (RETRYABLE_STATUS_CODES.has(response.status)) {
        // Only the final attempt's response is returned to the caller (for
        // error-body parsing) — every intermediate failed response is
        // discarded, so its body must be released here or the connection
        // leaks.
        const isLastAttempt = attempt >= maxRetries;
        attempt += 1;
        if (!isLastAttempt) {
          await response.body?.cancel().catch(() => undefined);
        }
        throw new RetryableStatusError(response);
      }
      return response;
    },
    {
      maxRetries,
      baseDelayMs: BASE_BACKOFF_MS,
      jitter: true,
      isRetryable: (e) => e instanceof TypeError || e instanceof RetryableStatusError,
    }
  ).catch((error) => {
    if (error instanceof RetryableStatusError) return error.response;
    throw error;
  });
}

/** Sentinel error used internally to signal a retryable HTTP status. */
class RetryableStatusError extends Error {
  constructor(public readonly response: Response) {
    super(`Retryable status: ${response.status}`);
    this.name = "RetryableStatusError";
  }
}

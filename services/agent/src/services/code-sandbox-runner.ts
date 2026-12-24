/**
 * Tier 2 read-only Code Mode sandbox (`CodeSandboxRunner`, #12948).
 *
 * Isolates model-generated JavaScript inside QuickJS WASM (`quickjs-emscripten`)
 * with strict per-run limits:
 *   - 16 MB memory ceiling (`setMemoryLimit`)
 *   - 1,000 ms wall timeout (interrupt handler + async pump deadline)
 *   - Concurrency semaphore = 3 (bounds peak RAM on DO apps-s-1vcpu-0.5gb)
 *   - Zero network, filesystem, or Node.js globals
 *   - Explicit `.dispose()` of every handle, context, and runtime in `finally`
 *
 * The `CodeSandboxRunner` interface is the seam for a future Cloudflare Dynamic
 * Workers (`worker_loaders`) backend without changing callers.
 */
import {
  RELEASE_SYNC,
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "quickjs-emscripten";

export const DEFAULT_SANDBOX_MEMORY_LIMIT_BYTES = 16 * 1024 * 1024;
const DEFAULT_SANDBOX_STACK_LIMIT_BYTES = 1024 * 1024;
export const DEFAULT_SANDBOX_TIMEOUT_MS = 1_000;
export const DEFAULT_MAX_CONCURRENT_SANDBOXES = 3;
const WASM_PAGE_BYTES = 64 * 1024;
/** Emscripten's prebuilt QuickJS WASM module expects INITIAL_MEMORY = 16 MB (256 pages). */
const MIN_WASM_PAGES = 256;

export type SandboxHostFunction = (...args: unknown[]) => unknown | Promise<unknown>;

export interface SandboxHostNamespace {
  readonly [key: string]: SandboxHostFunction | SandboxHostNamespace;
}

export type SandboxGlobals = Readonly<Record<string, SandboxHostFunction | object>>;

export interface CodeSandboxOptions {
  readonly memoryLimitBytes?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly globals?: SandboxGlobals | undefined;
  readonly signal?: AbortSignal | undefined;
}

export type CodeSandboxErrorCode = "timeout" | "memory_limit" | "runtime_error" | "aborted";

export interface CodeSandboxError {
  readonly code: CodeSandboxErrorCode;
  readonly message: string;
}

export interface CodeSandboxResult {
  readonly ok: boolean;
  readonly value?: unknown;
  readonly error?: CodeSandboxError;
  readonly durationMs: number;
}

export interface CodeSandboxRunner {
  run(code: string, options?: CodeSandboxOptions): Promise<CodeSandboxResult>;
}

export interface QuickJsSandboxRunnerOptions {
  readonly maxConcurrent?: number | undefined;
  readonly memoryLimitBytes?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly loadModule?: (() => Promise<QuickJSWASMModule>) | undefined;
  /** Test seam: pool modules returned by `loadModule` to verify poison eviction. */
  readonly poolInjectedModules?: boolean | undefined;
}

class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new RangeError(`maxConcurrent must be a positive integer, got ${maxConcurrent}`);
    }
  }

  async acquire(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false;
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return true;
    }
    return new Promise<boolean>((resolve) => {
      const onAbort = () => {
        const idx = this.waiters.indexOf(entry);
        if (idx !== -1) this.waiters.splice(idx, 1);
        resolve(false);
      };
      const entry = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve(true);
      };
      this.waiters.push(entry);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) {
      // Transfer slot ownership atomically so a new acquire() cannot barge in
      // before the woken waiter resumes its microtask.
      next();
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }
}

function formatThrownError(value: unknown): string {
  if (value instanceof Error) return value.message || value.name;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.message === "string" && record.message) return record.message;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function isPoisonedTrapError(err: unknown): boolean {
  if (typeof err === "object" && err !== null) {
    const wasmRuntimeError = (
      globalThis as { WebAssembly?: { RuntimeError?: abstract new (...args: never[]) => object } }
    ).WebAssembly?.RuntimeError;
    if (typeof wasmRuntimeError === "function" && err instanceof wasmRuntimeError) {
      return true;
    }
  }
  const message = formatThrownError(err);
  return /Aborted\(|memory access out of bounds|\bunreachable\b|RuntimeError/i.test(message);
}

function classifySandboxError(
  raw: unknown,
  timedOut: boolean,
  aborted: boolean,
  memoryExceeded: boolean
): CodeSandboxError {
  if (aborted) return { code: "aborted", message: "Sandbox execution was aborted." };
  if (memoryExceeded) {
    return { code: "memory_limit", message: "Query exceeded the 16 MB sandbox memory limit." };
  }
  const message = formatThrownError(raw);
  if (/out of memory|memory limit/i.test(message)) {
    return { code: "memory_limit", message: "Query exceeded the 16 MB sandbox memory limit." };
  }
  if (timedOut || /\binterrupted\b/i.test(message)) {
    return { code: "timeout", message: "Query exceeded the sandbox execution timeout." };
  }
  return { code: "runtime_error", message };
}

function readMemoryUsedBytes(runtime: QuickJSRuntime, ctx: QuickJSContext): number | undefined {
  let usageHandle: QuickJSHandle | undefined;
  let usedHandle: QuickJSHandle | undefined;
  try {
    usageHandle = runtime.computeMemoryUsage();
    usedHandle = ctx.getProp(usageHandle, "memory_used_size");
    const value = ctx.getNumber(usedHandle);
    return Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  } finally {
    safeDispose(usedHandle);
    safeDispose(usageHandle);
  }
}

function safeDispose(handle: QuickJSHandle | undefined): void {
  if (handle && handle.alive) handle.dispose();
}

function dumpAndDispose(ctx: QuickJSContext, handle: QuickJSHandle): unknown {
  try {
    return ctx.dump(handle);
  } finally {
    safeDispose(handle);
  }
}

function marshalViaJson(
  ctx: QuickJSContext,
  jsonParseFn: QuickJSHandle,
  value: unknown
): QuickJSHandle {
  if (value === undefined) return ctx.undefined;
  const serialized = JSON.stringify(value);
  if (serialized === undefined) return ctx.undefined;
  const strHandle = ctx.newString(serialized);
  try {
    const parsed = ctx.callFunction(jsonParseFn, ctx.undefined, strHandle);
    if (parsed.error) {
      const errMessage = formatThrownError(dumpAndDispose(ctx, parsed.error));
      throw new Error(errMessage);
    }
    return parsed.value;
  } finally {
    safeDispose(strHandle);
  }
}

function createHostErrorHandle(ctx: QuickJSContext, err: unknown): QuickJSHandle {
  const message = formatThrownError(err);
  const errorHandle = ctx.newError(message);
  if (typeof err === "object" && err !== null && "problemDetails" in err) {
    const problem = (err as { problemDetails?: unknown }).problemDetails;
    if (typeof problem === "object" && problem !== null && ctx.alive) {
      const status = (problem as { status?: unknown }).status;
      if (typeof status === "number") {
        const statusHandle = ctx.newNumber(status);
        ctx.setProp(errorHandle, "status", statusHandle);
        safeDispose(statusHandle);
      }
      const type = (problem as { type?: unknown }).type;
      if (typeof type === "string") {
        const typeHandle = ctx.newString(type);
        ctx.setProp(errorHandle, "type", typeHandle);
        safeDispose(typeHandle);
      }
    }
  }
  return errorHandle;
}

interface HostPumpState {
  disposed: boolean;
  inFlight: number;
  readonly activeDeferreds: Set<QuickJSDeferredPromise>;
  readonly settled: Array<() => void>;
  wake: (() => void) | null;
}

function mountHostEntry(
  ctx: QuickJSContext,
  target: QuickJSHandle,
  key: string,
  entry: unknown,
  jsonParseFn: QuickJSHandle,
  pump: HostPumpState
): void {
  if (typeof entry === "function") {
    const fnHandle = ctx.newFunction(key, (...argHandles) => {
      const args = argHandles.map((arg) => ctx.dump(arg));
      const deferred = ctx.newPromise();
      pump.activeDeferreds.add(deferred);
      pump.inFlight += 1;

      Promise.resolve()
        .then(() => entry(...args))
        .then(
          (value) => {
            pump.settled.push(() => {
              if (pump.disposed || !pump.activeDeferreds.has(deferred)) return;
              pump.activeDeferreds.delete(deferred);
              try {
                const valueHandle = marshalViaJson(ctx, jsonParseFn, value);
                try {
                  deferred.resolve(valueHandle);
                } finally {
                  safeDispose(valueHandle);
                }
              } catch (err) {
                const errHandle = createHostErrorHandle(ctx, err);
                try {
                  deferred.reject(errHandle);
                } finally {
                  safeDispose(errHandle);
                }
              } finally {
                deferred.dispose();
              }
            });
          },
          (err: unknown) => {
            pump.settled.push(() => {
              if (pump.disposed || !pump.activeDeferreds.has(deferred)) return;
              pump.activeDeferreds.delete(deferred);
              const errHandle = createHostErrorHandle(ctx, err);
              try {
                deferred.reject(errHandle);
              } finally {
                safeDispose(errHandle);
                deferred.dispose();
              }
            });
          }
        )
        .finally(() => {
          pump.inFlight -= 1;
          pump.wake?.();
        });

      return deferred.handle;
    });
    try {
      ctx.setProp(target, key, fnHandle);
    } finally {
      safeDispose(fnHandle);
    }
    return;
  }

  if (typeof entry !== "object" || entry === null) {
    return;
  }
  const objHandle = ctx.newObject();
  try {
    for (const [childKey, childValue] of Object.entries(entry)) {
      mountHostEntry(ctx, objHandle, childKey, childValue, jsonParseFn, pump);
    }
    ctx.setProp(target, key, objHandle);
  } finally {
    safeDispose(objHandle);
  }
}

function getJsonParseHandle(ctx: QuickJSContext): QuickJSHandle {
  const jsonHandle = ctx.getProp(ctx.global, "JSON");
  try {
    return ctx.getProp(jsonHandle, "parse");
  } finally {
    safeDispose(jsonHandle);
  }
}

function drainSettledCallbacks(pump: HostPumpState): void {
  while (pump.settled.length > 0 && !pump.disposed) {
    const task = pump.settled.shift();
    task?.();
  }
}

function waitForPumpEvent(
  pump: HostPumpState,
  remainingMs: number,
  signal: AbortSignal | undefined
): Promise<void> {
  return new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      pump.wake = null;
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, Math.max(1, remainingMs));
    pump.wake = finish;
    if (signal) {
      if (signal.aborted) {
        finish();
        return;
      }
      signal.addEventListener("abort", finish, { once: true });
    }
  });
}

function wrapUserCode(code: string): string {
  return `(async () => {\n${code}\n})()`;
}

type BaseModuleLoader = Awaited<ReturnType<typeof RELEASE_SYNC.importModuleLoader>>;
type CallableModuleLoader = Extract<BaseModuleLoader, (...args: never[]) => unknown>;
let cachedBaseLoader: Promise<CallableModuleLoader> | undefined;

interface WasmMemoryLike {
  readonly buffer: ArrayBuffer;
}

interface WasmMemoryConstructor {
  new (descriptor: { readonly initial: number; readonly maximum: number }): WasmMemoryLike;
}

function getWasmMemoryCtor(): WasmMemoryConstructor {
  const ctor = (globalThis as { WebAssembly?: { Memory?: WasmMemoryConstructor } }).WebAssembly
    ?.Memory;
  if (!ctor) {
    throw new Error("WebAssembly.Memory is unavailable in this runtime.");
  }
  return ctor;
}

function getBaseModuleLoader(): Promise<CallableModuleLoader> {
  if (!cachedBaseLoader) {
    const promise: Promise<CallableModuleLoader> = RELEASE_SYNC.importModuleLoader()
      .then((imported): CallableModuleLoader => {
        if (typeof imported === "function") return imported;
        const inner = imported.default;
        return typeof inner === "function" ? inner : inner.default;
      })
      .catch((err) => {
        cachedBaseLoader = undefined;
        throw err;
      });
    cachedBaseLoader = promise;
    return promise;
  }
  return cachedBaseLoader;
}

/**
 * Instantiates a QuickJS WASM module backed by a hard-capped `WebAssembly.Memory`.
 * `quickjs-emscripten`'s `setMemoryLimit` alone stops single large allocations
 * (e.g. `new Uint8Array(20 MB)`) but can be bypassed by repeated smaller array or
 * string allocations; capping `WebAssembly.Memory.maximum` makes breaching the
 * ceiling impossible at the WASM engine level.
 */
async function createBoundedQuickJsModule(memoryLimitBytes: number): Promise<QuickJSWASMModule> {
  const maxPages = Math.max(MIN_WASM_PAGES, Math.ceil(memoryLimitBytes / WASM_PAGE_BYTES));
  const baseLoader = await getBaseModuleLoader();
  const WasmMemory = getWasmMemoryCtor();
  const wrappedLoader: CallableModuleLoader = (options) =>
    baseLoader({
      ...options,
      wasmMemory: new WasmMemory({
        initial: MIN_WASM_PAGES,
        maximum: maxPages,
      }),
    });
  return newQuickJSWASMModuleFromVariant({
    ...RELEASE_SYNC,
    importModuleLoader: async () => wrappedLoader,
  });
}

export class QuickJsSandboxRunner implements CodeSandboxRunner {
  private readonly semaphore: Semaphore;
  private readonly defaultMemoryLimitBytes: number;
  private readonly defaultTimeoutMs: number;
  private readonly loadModule:
    ((memoryLimitBytes: number) => Promise<QuickJSWASMModule>) | undefined;
  private readonly poolInjectedModules: boolean;
  private readonly idleModules = new Map<number, QuickJSWASMModule[]>();

  constructor(options: QuickJsSandboxRunnerOptions = {}) {
    this.semaphore = new Semaphore(options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT_SANDBOXES);
    this.defaultMemoryLimitBytes = options.memoryLimitBytes ?? DEFAULT_SANDBOX_MEMORY_LIMIT_BYTES;
    this.defaultTimeoutMs = options.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS;
    this.loadModule = options.loadModule ? () => options.loadModule!() : undefined;
    this.poolInjectedModules = options.poolInjectedModules === true;
  }

  private async acquireModule(memoryLimitBytes: number): Promise<{
    readonly module: QuickJSWASMModule;
    readonly poolKey: number | null;
  }> {
    if (this.loadModule && !this.poolInjectedModules) {
      return { module: await this.loadModule(memoryLimitBytes), poolKey: null };
    }
    const maxPages = Math.max(MIN_WASM_PAGES, Math.ceil(memoryLimitBytes / WASM_PAGE_BYTES));
    const bucket = this.idleModules.get(maxPages);
    const existing = bucket?.pop();
    if (existing) return { module: existing, poolKey: maxPages };
    const module = this.loadModule
      ? await this.loadModule(memoryLimitBytes)
      : await createBoundedQuickJsModule(memoryLimitBytes);
    return { module, poolKey: maxPages };
  }

  private releaseModule(module: QuickJSWASMModule, poolKey: number | null): void {
    if (poolKey === null) return;
    let bucket = this.idleModules.get(poolKey);
    if (!bucket) {
      bucket = [];
      this.idleModules.set(poolKey, bucket);
    }
    bucket.push(module);
  }

  async run(code: string, options: CodeSandboxOptions = {}): Promise<CodeSandboxResult> {
    const startedAt = Date.now();
    const memoryLimitBytes = options.memoryLimitBytes ?? this.defaultMemoryLimitBytes;
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const signal = options.signal;

    if (signal?.aborted) {
      return {
        ok: false,
        error: { code: "aborted", message: "Sandbox execution was aborted." },
        durationMs: 0,
      };
    }

    const acquiredSlot = await this.semaphore.acquire(signal);
    if (!acquiredSlot) {
      return {
        ok: false,
        error: { code: "aborted", message: "Sandbox execution was aborted." },
        durationMs: Date.now() - startedAt,
      };
    }
    let quickJs: QuickJSWASMModule | undefined;
    let poolKey: number | null = null;
    let poisoned = false;
    let runtime: QuickJSRuntime | undefined;
    let ctx: QuickJSContext | undefined;
    let jsonParseFn: QuickJSHandle | undefined;
    let promiseHandle: QuickJSHandle | undefined;

    const pump: HostPumpState = {
      disposed: false,
      inFlight: 0,
      activeDeferreds: new Set(),
      settled: [],
      wake: null,
    };

    try {
      const deadline = Date.now() + timeoutMs;
      if (signal?.aborted) {
        return {
          ok: false,
          error: { code: "aborted", message: "Sandbox execution was aborted." },
          durationMs: Date.now() - startedAt,
        };
      }

      let memoryExceeded = false;
      const isMemoryExceeded = (): boolean => {
        if (!runtime || !ctx || !ctx.alive || pump.disposed) return memoryExceeded;
        const used = readMemoryUsedBytes(runtime, ctx);
        if (used !== undefined && used > memoryLimitBytes) {
          memoryExceeded = true;
          return true;
        }
        return false;
      };

      const acquired = await this.acquireModule(memoryLimitBytes);
      quickJs = acquired.module;
      poolKey = acquired.poolKey;
      runtime = quickJs.newRuntime();
      runtime.setMemoryLimit(memoryLimitBytes);
      runtime.setMaxStackSize(DEFAULT_SANDBOX_STACK_LIMIT_BYTES);
      runtime.setInterruptHandler(() => {
        if (signal?.aborted || Date.now() >= deadline) return true;
        return isMemoryExceeded();
      });

      ctx = runtime.newContext();
      jsonParseFn = getJsonParseHandle(ctx);

      if (options.globals) {
        for (const [key, entry] of Object.entries(options.globals)) {
          mountHostEntry(ctx, ctx.global, key, entry, jsonParseFn, pump);
        }
      }

      const evalResult = ctx.evalCode(wrapUserCode(code), "venue-query.js");
      if (evalResult.error) {
        const rawErr = dumpAndDispose(ctx, evalResult.error);
        return {
          ok: false,
          error: classifySandboxError(
            rawErr,
            Date.now() >= deadline,
            Boolean(signal?.aborted),
            memoryExceeded
          ),
          durationMs: Date.now() - startedAt,
        };
      }
      promiseHandle = evalResult.value;

      while (true) {
        drainSettledCallbacks(pump);

        const jobResult = runtime.executePendingJobs();
        if (jobResult.error) {
          const rawErr = dumpAndDispose(ctx, jobResult.error);
          return {
            ok: false,
            error: classifySandboxError(
              rawErr,
              Date.now() >= deadline,
              Boolean(signal?.aborted),
              memoryExceeded
            ),
            durationMs: Date.now() - startedAt,
          };
        }

        if (isMemoryExceeded()) {
          return {
            ok: false,
            error: {
              code: "memory_limit",
              message: "Query exceeded the 16 MB sandbox memory limit.",
            },
            durationMs: Date.now() - startedAt,
          };
        }

        const state = ctx.getPromiseState(promiseHandle);
        if (state.type === "fulfilled") {
          const value = dumpAndDispose(ctx, state.value);
          return {
            ok: true,
            value,
            durationMs: Date.now() - startedAt,
          };
        }
        if (state.type === "rejected") {
          const rawErr = dumpAndDispose(ctx, state.error);
          return {
            ok: false,
            error: classifySandboxError(
              rawErr,
              Date.now() >= deadline,
              Boolean(signal?.aborted),
              memoryExceeded
            ),
            durationMs: Date.now() - startedAt,
          };
        }

        if (signal?.aborted) {
          return {
            ok: false,
            error: { code: "aborted", message: "Sandbox execution was aborted." },
            durationMs: Date.now() - startedAt,
          };
        }
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          return {
            ok: false,
            error: { code: "timeout", message: "Query exceeded the sandbox execution timeout." },
            durationMs: Date.now() - startedAt,
          };
        }

        if (pump.settled.length > 0) continue;
        await waitForPumpEvent(pump, remainingMs, signal);
      }
    } catch (err) {
      if (isPoisonedTrapError(err)) poisoned = true;
      return {
        ok: false,
        error: classifySandboxError(err, false, Boolean(signal?.aborted), false),
        durationMs: Date.now() - startedAt,
      };
    } finally {
      pump.disposed = true;
      pump.wake = null;
      pump.settled.length = 0;
      try {
        for (const deferred of pump.activeDeferreds) {
          if (deferred.alive) deferred.dispose();
        }
        pump.activeDeferreds.clear();
        safeDispose(promiseHandle);
        safeDispose(jsonParseFn);
        if (ctx && ctx.alive) ctx.dispose();
        if (runtime && runtime.alive) runtime.dispose();
      } catch (disposeErr) {
        // Any trap/assertion failure during teardown means this WASM module must not be reused.
        poisoned = true;
        if (isPoisonedTrapError(disposeErr)) {
          pump.activeDeferreds.clear();
        }
      }
      if (quickJs && !poisoned) this.releaseModule(quickJs, poolKey);
      this.semaphore.release();
    }
  }
}

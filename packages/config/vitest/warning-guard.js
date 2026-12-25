import { afterAll, afterEach, beforeEach, vi } from "vitest";

const PROCESS_GUARD_KEY = Symbol.for("@mbe/config/vitest-warning-guard:process");
const CONTEXT_GUARD_KEY = Symbol.for("@mbe/config/vitest-warning-guard:context");

/**
 * Formats a captured console or Node process warning entry into a single
 * readable line for failure messages.
 *
 * @param {{ kind: string; args: unknown[] }} entry
 * @returns {string}
 */
export function formatWarningEntry(entry) {
  const detail = entry.args
    .map((arg) => {
      if (arg instanceof Error) return arg.stack ?? arg.message;
      if (typeof arg === "string") return arg;
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(" ");
  return `[${entry.kind}] ${detail}`;
}

/**
 * Installs at most one `process.on("warning")` listener on the Node worker
 * process (shared across VM contexts under `vmThreads`, where `globalThis` is
 * per-file). Always routes warnings to the currently active context buffer.
 *
 * @param {import("./warning-guard.js").WarningGuardEntry[]} buffer
 */
function registerProcessWarningListener(buffer) {
  const proc =
    /** @type {NodeJS.Process & Record<symbol, { buffer: import("./warning-guard.js").WarningGuardEntry[] } | undefined>} */ (
      process
    );
  if (proc[PROCESS_GUARD_KEY]) {
    proc[PROCESS_GUARD_KEY].buffer = buffer;
    return;
  }

  const slot = { buffer };
  proc[PROCESS_GUARD_KEY] = slot;

  /** @type {(warning: Error) => void} */
  const onProcessWarning = (warning) => {
    const label = warning.name && warning.name !== "Error" ? `[${warning.name}] ` : "";
    const code = /** @type {{ code?: string }} */ (warning).code;
    const codePrefix = code ? `[${code}] ` : "";
    slot.buffer.push({
      kind: "process.warning",
      args: [`${codePrefix}${label}${warning.message}`],
    });
  };

  process.on("warning", onProcessWarning);
}

/**
 * Creates the per-context guard state (shared across files under `isolate: false`,
 * and re-bound to the single process-level warning listener under `vmThreads`).
 *
 * @returns {import("./warning-guard.js").WarningGuardState}
 */
function getGuardState() {
  const g =
    /** @type {Record<symbol, import("./warning-guard.js").WarningGuardState | undefined>} */ (
      globalThis
    );
  if (g[CONTEXT_GUARD_KEY]) {
    registerProcessWarningListener(g[CONTEXT_GUARD_KEY].buffer);
    return g[CONTEXT_GUARD_KEY];
  }

  /** @type {import("./warning-guard.js").WarningGuardEntry[]} */
  const buffer = [];
  const originalWarn = console.warn;
  const originalError = console.error;

  registerProcessWarningListener(buffer);

  /** @type {(...args: unknown[]) => void} */
  const warnWrapper = (...args) => {
    buffer.push({ kind: "console.warn", args });
    originalWarn.apply(console, args);
  };
  /** @type {(...args: unknown[]) => void} */
  const errorWrapper = (...args) => {
    buffer.push({ kind: "console.error", args });
    originalError.apply(console, args);
  };

  const state = {
    buffer,
    originalWarn,
    originalError,
    hadSpyBeforeEach: { warn: false, error: false },
    wrapper: {
      warn: warnWrapper,
      error: errorWrapper,
    },
  };

  g[CONTEXT_GUARD_KEY] = state;
  return state;
}

/**
 * Wraps `console[level]` with the singleton guard wrapper unless a spy is already active.
 *
 * @param {import("./warning-guard.js").WarningGuardState} state
 * @param {"warn" | "error"} level
 * @returns {boolean} true if a spy was already active before wrapping
 */
function ensureWrapped(state, level) {
  const current = console[level];
  if (current === state.wrapper[level]) {
    return false;
  }
  if (vi.isMockFunction(current)) {
    return true;
  }
  console[level] = state.wrapper[level];
  return false;
}

/**
 * Drains the warning buffer and throws if any unexpected warnings were emitted.
 *
 * @param {import("./warning-guard.js").WarningGuardState} state
 * @param {string} phase
 */
export function assertNoWarnings(state, phase) {
  if (state.buffer.length === 0) return;
  const entries = state.buffer.splice(0, state.buffer.length);
  const lines = entries.map((entry) => `  - ${formatWarningEntry(entry)}`).join("\n");
  throw new Error(
    `Unexpected console/process warning(s) emitted during ${phase}:\n${lines}\n\n` +
      `Fix the root cause instead of silencing warnings. For tests that intentionally trigger logging, ` +
      `explicitly spy and assert with vi.spyOn(console, "warn" | "error").mockImplementation(() => {}).`
  );
}

/**
 * Creates a standalone, testable warning guard controller. Used directly by
 * `warning-guard.test.ts` without tripping the active worker guard.
 *
 * @param {{ emitter?: Pick<NodeJS.EventEmitter, "on" | "off">; targetConsole?: Pick<Console, "warn" | "error"> }} [opts]
 */
export function createWarningGuardController(opts = {}) {
  const emitter = opts.emitter ?? process;
  const targetConsole = opts.targetConsole ?? console;
  /** @type {import("./warning-guard.js").WarningGuardEntry[]} */
  const buffer = [];
  const originalWarn = targetConsole.warn;
  const originalError = targetConsole.error;
  let hadWarnSpy = false;
  let hadErrorSpy = false;

  /** @param {Error} warning */
  const onProcessWarning = (warning) => {
    const code = /** @type {{ code?: string }} */ (warning).code;
    const codePrefix = code ? `[${code}] ` : "";
    buffer.push({ kind: "process.warning", args: [`${codePrefix}${warning.message}`] });
  };

  /** @param {"warn" | "error"} level */
  const wrap = (level) => {
    const current = targetConsole[level];
    if (vi.isMockFunction(current)) return true;
    const wrapper = /** @param {...unknown[]} args */ (...args) => {
      buffer.push({ kind: `console.${level}`, args });
    };
    targetConsole[level] = wrapper;
    return false;
  };

  return {
    buffer,
    before() {
      emitter.on("warning", onProcessWarning);
      hadWarnSpy = wrap("warn");
      hadErrorSpy = wrap("error");
    },
    after(phase = "test") {
      emitter.off("warning", onProcessWarning);
      if (!hadWarnSpy && targetConsole.warn !== originalWarn) targetConsole.warn = originalWarn;
      if (!hadErrorSpy && targetConsole.error !== originalError) {
        targetConsole.error = originalError;
      }
      assertNoWarnings({ buffer }, phase);
    },
  };
}

// Captured before any test can install fake timers.
const realNextTick = process.nextTick.bind(process);

/** Resolves after Node has delivered already-emitted process warnings. */
function flushProcessWarnings() {
  return new Promise((resolve) => realNextTick(resolve));
}

const state = getGuardState();
ensureWrapped(state, "warn");
ensureWrapped(state, "error");

beforeEach(() => {
  registerProcessWarningListener(state.buffer);
  state.hadSpyBeforeEach.warn = ensureWrapped(state, "warn");
  state.hadSpyBeforeEach.error = ensureWrapped(state, "error");
});

afterEach(async () => {
  // If a test installed a spy inside `it(...)` and forgot to call mockRestore(),
  // restore the singleton guard wrapper so subsequent tests stay guarded and
  // `vi.restoreAllMocks()` ordering can never double-wrap. Spies installed in
  // `beforeAll` (already present in `beforeEach`) are kept intact.
  if (!state.hadSpyBeforeEach.warn && console.warn !== state.wrapper.warn) {
    console.warn = state.wrapper.warn;
  }
  if (!state.hadSpyBeforeEach.error && console.error !== state.wrapper.error) {
    console.error = state.wrapper.error;
  }
  await flushProcessWarnings();
  assertNoWarnings(state, "test");
});

afterAll(async () => {
  await flushProcessWarnings();
  assertNoWarnings(state, "test file teardown/import");
});

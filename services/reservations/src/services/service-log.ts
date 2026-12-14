/**
 * The reservations service's one logging seam (ADR-062). app.ts binds the
 * Fastify (pino) logger at boot, as it does for the other `set*Logger` hooks;
 * every service module logs through `serviceLog()` so output carries pino's
 * redaction and JSON shape.
 */
export interface ServiceLog {
  error(obj: object, msg: string): void;
  error(msg: string): void;
  warn(obj: object, msg: string): void;
  warn(msg: string): void;
  info(obj: object, msg: string): void;
  info(msg: string): void;
}

type Level = "error" | "warn" | "info";

let bound: ServiceLog | null = null;

export function setServiceLogger(next: ServiceLog | null): void {
  bound = next;
}

/**
 * Before the logger is bound (config checks that run ahead of buildApp's
 * Fastify instance, and module-scope reads at import) no pino instance exists.
 * This is the single console site left in the service: it keeps the line
 * visible and in the same JSON shape the old per-module fallbacks wrote.
 */
function emitUnbound(level: Level, first: object | string, msg?: string): void {
  const line = typeof first === "string" ? first : JSON.stringify({ level, msg, ...first });
  // eslint-disable-next-line no-console -- no pino instance exists before buildApp binds one (ADR-062)
  console[level](line);
}

function call(level: Level, first: object | string, msg?: string): void {
  if (!bound) return emitUnbound(level, first, msg);
  if (typeof first === "string") bound[level](first);
  else bound[level](first, msg ?? "");
}

const log: ServiceLog = {
  error: (first: object | string, msg?: string) => call("error", first, msg),
  warn: (first: object | string, msg?: string) => call("warn", first, msg),
  info: (first: object | string, msg?: string) => call("info", first, msg),
};

export function serviceLog(): ServiceLog {
  return log;
}

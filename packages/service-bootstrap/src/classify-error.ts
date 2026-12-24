import { titleForStatus } from "@mbe/types";

interface CustomError extends Error {
  statusCode?: unknown;
  status?: unknown;
  code?: string;
  meta?: Record<string, unknown>;
  validation?: Array<{
    keyword: string;
    instancePath?: string;
    dataPath?: string;
    schemaPath?: string;
    params?: Record<string, unknown>;
    message?: string;
  }>;
  issues?: ReadonlyArray<{
    path?: ReadonlyArray<PropertyKey>;
    message?: string;
  }>;
  details?: Record<string, unknown>;
}

export interface ErrorClassification {
  status: number;
  title: string;
  detail: string;
  extensions: Record<string, unknown>;
}

function validHttpErrorStatus(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 400 && value < 600
    ? value
    : undefined;
}

export function classifyError(err: unknown): ErrorClassification {
  if (!err || typeof err !== "object") {
    return {
      status: 500,
      title: titleForStatus(500),
      detail: "An unexpected error occurred",
      extensions: {},
    };
  }

  const e = err as CustomError;

  // AppError (@mbe/types): a deliberately-thrown domain error carrying a
  // machine-readable `code` plus an explicit HTTP status. Emit the code as an
  // RFC 9457 extension member so clients keep a stable discriminator that does
  // not collapse into the generic HTTP status title. Guarded on the AppError
  // name so generic Fastify errors (FST_ERR_*) never leak their internal codes.
  const appStatus = validHttpErrorStatus(e.statusCode);
  if (e.name === "AppError" && typeof e.code === "string" && appStatus !== undefined) {
    return {
      status: appStatus,
      title: titleForStatus(appStatus),
      detail: e.message,
      extensions: { code: e.code },
    };
  }

  const isPrisma =
    e.name === "PrismaClientKnownRequestError" ||
    e.constructor?.name === "PrismaClientKnownRequestError" ||
    (typeof e.code === "string" && e.code.startsWith("P2"));

  if (isPrisma) {
    return classifyPrismaError(e);
  }

  if (e.validation) {
    return classifyValidationError(e);
  }

  // ZodError (from manual Schema.parse calls in route handlers after Ajv):
  // match by name + issues array so service-bootstrap keeps zero zod dependency.
  if (e.name === "ZodError" && Array.isArray(e.issues)) {
    return classifyZodError(e.issues);
  }

  if (
    typeof e.statusCode === "number" &&
    Number.isInteger(e.statusCode) &&
    e.statusCode >= 400 &&
    e.statusCode < 500
  ) {
    return classifyHttpError(e);
  }

  // Unclassified error: never echo the raw exception message to the client
  // (CWE-209 information disclosure) — it may carry internal implementation
  // details, file paths, or hostnames. The full error is already logged
  // server-side by the Fastify error handler (error-handler.ts). An error
  // that legitimately wants to surface its message should be thrown as an
  // AppError instead, which has its own branch above.
  const status = validHttpErrorStatus(e.statusCode) ?? validHttpErrorStatus(e.status) ?? 500;
  return {
    status,
    title: titleForStatus(status),
    detail: "An unexpected error occurred",
    extensions: {},
  };
}

// Client-facing details are generic on purpose (#8261, CWE-209): Prisma's
// `meta` and `message` carry constraint, column and model names. The error
// handler logs the full error — `meta` included — before classifying it.
function classifyPrismaError(e: CustomError): ErrorClassification {
  const prismaCode = e.code || "";
  const extensions: Record<string, unknown> = { prismaCode };

  if (prismaCode === "P2025") {
    return { status: 404, title: "Not Found", detail: "Record not found", extensions };
  }

  if (prismaCode === "P2002") {
    return {
      status: 409,
      title: "Conflict",
      detail: "A record with these details already exists",
      extensions,
    };
  }

  if (prismaCode === "P2003") {
    return {
      status: 409,
      title: "Conflict",
      detail: "This item is still in use by other records",
      extensions,
    };
  }

  return {
    status: 500,
    title: "Database Error",
    detail: "A database error occurred",
    extensions,
  };
}

function classifyValidationError(e: CustomError): ErrorClassification {
  const validationMsgs = (e.validation ?? []).map((v) => {
    const path = v.instancePath || v.dataPath || "";
    const field = path.startsWith("/")
      ? path.slice(1)
      : (v.params?.missingProperty as string) || "";
    const fieldPrefix = field ? `'${field}' ` : "";
    return `${fieldPrefix}${v.message || ""}`;
  });
  return {
    status: 400,
    title: "Bad Request",
    detail: `Validation failed: ${validationMsgs.join(", ")}`,
    extensions: { details: { validation: e.validation } },
  };
}

function classifyZodError(
  issues: ReadonlyArray<{ path?: ReadonlyArray<PropertyKey>; message?: string }>
): ErrorClassification {
  const validationMsgs = issues.map((issue) => {
    const field = (issue.path ?? []).map(String).join(".");
    const fieldPrefix = field ? `'${field}' ` : "";
    return `${fieldPrefix}${issue.message || "Invalid value"}`;
  });
  return {
    status: 400,
    title: "Bad Request",
    detail: `Validation failed: ${validationMsgs.join(", ")}`,
    extensions: { details: { validation: issues } },
  };
}

function classifyHttpError(e: CustomError): ErrorClassification {
  const status = e.statusCode as number;
  const extensions: Record<string, unknown> = {};
  if (e.details) {
    extensions.details = e.details;
  }
  return {
    status,
    title: titleForStatus(status),
    detail: e.message,
    extensions,
  };
}

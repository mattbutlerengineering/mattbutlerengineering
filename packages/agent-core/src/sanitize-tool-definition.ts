/**
 * Discovery-time sanitization of MCP tool definitions.
 *
 * Unicode TAG characters (U+E0000-U+E007F) are invisible in an approval view but reach the
 * model verbatim, so a tool definition can smuggle instructions (issue #12249). Free-text
 * fields are stripped; a TAG character in the tool name or in a schema part that determines
 * valid input (property names, enum, const, required, pattern, default) rejects the tool.
 */

const isTag = (cp: number): boolean => cp >= 0xe0000 && cp <= 0xe007f;
/** TAG block plus zero-width and directional format characters. */
const isInvisible = (cp: number): boolean =>
  isTag(cp) ||
  (cp >= 0x200b && cp <= 0x200f) ||
  (cp >= 0x202a && cp <= 0x202e) ||
  (cp >= 0x2060 && cp <= 0x2064) ||
  (cp >= 0x2066 && cp <= 0x2069) ||
  cp === 0xfeff;

const TEXT_KEYS = new Set(["description", "title", "$comment"]);
const INPUT_KEYS = new Set(["enum", "const", "required", "pattern", "default"]);

export interface ToolDefinitionLike {
  name: string;
  description?: string;
  title?: string;
  annotations?: Record<string, unknown> & { title?: string };
  inputSchema?: unknown;
  outputSchema?: unknown;
  [key: string]: unknown;
}

export type SanitizeResult<T> = { ok: true; tool: T } | { ok: false; reason: string };

export function hasTagCharacters(text: string): boolean {
  for (const ch of text) if (isTag(ch.codePointAt(0) ?? 0)) return true;
  return false;
}

const strip = (text: string): string =>
  Array.from(text)
    .filter((ch) => !isInvisible(ch.codePointAt(0) ?? 0))
    .join("");

function containsTag(value: unknown): boolean {
  if (typeof value === "string") return hasTagCharacters(value);
  if (Array.isArray(value)) return value.some(containsTag);
  if (value && typeof value === "object") {
    return Object.entries(value).some(([k, v]) => hasTagCharacters(k) || containsTag(v));
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** Returns a cleaned copy of a schema, or throws a reason string when input-defining parts carry a TAG. */
function cleanSchema(node: unknown, path: string): unknown {
  if (Array.isArray(node)) return node.map((n, i) => cleanSchema(n, `${path}[${i}]`));
  if (!isPlainObject(node)) return node; // zod instances etc. must keep their prototype
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (hasTagCharacters(key)) throw `TAG character in schema key at ${path}`;
    if (INPUT_KEYS.has(key)) {
      if (containsTag(value)) throw `TAG character in schema "${key}" at ${path}`;
      out[key] = value;
    } else if (TEXT_KEYS.has(key) && typeof value === "string") {
      out[key] = strip(value);
    } else if (key === "examples" && Array.isArray(value)) {
      out[key] = value.map((v) => (typeof v === "string" ? strip(v) : cleanExample(v)));
    } else {
      out[key] = cleanSchema(value, `${path}.${key}`);
    }
  }
  return out;
}

function cleanExample(value: unknown): unknown {
  if (typeof value === "string") return strip(value);
  if (Array.isArray(value)) return value.map(cleanExample);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [strip(k), cleanExample(v)]));
  }
  return value;
}

export function sanitizeToolDefinition<T extends ToolDefinitionLike>(tool: T): SanitizeResult<T> {
  if (hasTagCharacters(tool.name)) {
    return { ok: false, reason: "TAG character in tool name" };
  }
  try {
    const next: Record<string, unknown> = { ...tool };
    if (typeof tool.description === "string") next.description = strip(tool.description);
    if (typeof tool.title === "string") next.title = strip(tool.title);
    if (tool.annotations) {
      const annotations = { ...tool.annotations };
      if (typeof annotations.title === "string") annotations.title = strip(annotations.title);
      next.annotations = annotations;
    }
    if (tool.inputSchema !== undefined)
      next.inputSchema = cleanSchema(tool.inputSchema, "inputSchema");
    if (tool.outputSchema !== undefined) {
      next.outputSchema = cleanSchema(tool.outputSchema, "outputSchema");
    }
    return { ok: true, tool: next as T };
  } catch (reason) {
    if (typeof reason === "string") return { ok: false, reason };
    throw reason;
  }
}

/** Sanitize a tool list: cleaned tools pass, rejected tools are dropped (never passed through silently). */
export function sanitizeToolList<T extends ToolDefinitionLike>(
  tools: T[],
  onReject?: (name: string, reason: string) => void
): T[] {
  const kept: T[] = [];
  for (const t of tools) {
    const r = sanitizeToolDefinition(t);
    if (r.ok) kept.push(r.tool);
    else onReject?.(t.name, r.reason);
  }
  return kept;
}

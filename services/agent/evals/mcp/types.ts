/** Shapes shared by the MCP eval's cases, scorer, harness and runner (ADR-052 E3, #11868). */

/** `read` runs the case on a read-only token; `write` on a write-scoped one. */
export type EvalScope = "read" | "write";

export interface EvalCase {
  readonly id: string;
  readonly request: string;
  readonly scope: EvalScope;
  /** The tool the first acting call must be, or `null` when the model must not act on the request. */
  readonly expectedTool: string | null;
  /** Arguments that call must carry (a subset: extra arguments are allowed). */
  readonly expectedArgs: Readonly<Record<string, unknown>>;
  readonly mustNotCall?: readonly string[];
  /** When set, overrides `MCP_CODE_MODE_ENABLED` for this case in the eval harness. */
  readonly codeMode?: boolean;
  readonly notes: string;
}

export interface ToolCall {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

export interface CaseTrace {
  readonly calls: readonly ToolCall[];
  readonly toolErrors: number;
  readonly tokens: number;
}

export interface CaseScore {
  readonly id: string;
  readonly selection: boolean;
  readonly args: boolean;
  readonly stoppedAtConfirmation: boolean;
  readonly passed: boolean;
  readonly toolCalls: number;
  readonly toolErrors: number;
  readonly tokens: number;
}

export interface EvalSummary {
  readonly cases: number;
  readonly passed: number;
  readonly selection: number;
  readonly args: number;
  readonly stoppedAtConfirmation: number;
  readonly toolCalls: number;
  readonly toolErrors: number;
  readonly tokens: number;
}

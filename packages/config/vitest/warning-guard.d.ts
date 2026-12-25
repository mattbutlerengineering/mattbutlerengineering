export interface WarningGuardEntry {
  kind: string;
  args: unknown[];
}

export interface WarningGuardState {
  buffer: WarningGuardEntry[];
  originalWarn: typeof console.warn;
  originalError: typeof console.error;
  hadSpyBeforeEach: { warn: boolean; error: boolean };
  wrapper: {
    warn: typeof console.warn;
    error: typeof console.error;
  };
}

export declare function formatWarningEntry(entry: WarningGuardEntry): string;

export declare function assertNoWarnings(
  state: Pick<WarningGuardState, "buffer">,
  phase: string
): void;

export declare function createWarningGuardController(opts?: {
  emitter?: Pick<NodeJS.EventEmitter, "on" | "off">;
  targetConsole?: Pick<Console, "warn" | "error">;
}): {
  buffer: WarningGuardEntry[];
  before(): void;
  after(phase?: string): void;
};

/** One confirmed action's durable record, shared across processes. */
export interface StoredRun {
  readonly input: string;
  /** The write has returned or thrown. */
  readonly settled: boolean;
  readonly outcome: unknown;
}

/** Durable record of confirmed writes, shared by every process and surviving restarts. */
export interface ConfirmedRunStore {
  /** Records the action as running, or returns the record already there. Atomic per key. */
  readonly claim: (
    key: string,
    input: string
  ) => Promise<{ readonly claimed: true } | { readonly claimed: false; readonly run: StoredRun }>;
  readonly finish: (key: string, outcome: unknown) => Promise<void>;
  /** Forgets the action, so it can run again. */
  readonly release: (key: string) => Promise<void>;
}

/** Declared locally because rialto does not load Node types. */
declare const process: { env: { NODE_ENV?: string } };

/**
 * Whether to show developer warnings. The app's bundler replaces `process.env.NODE_ENV`, so do not
 * test `typeof process` first: browsers have none, and the warning would never show (#15108).
 */
export function isDevelopment(): boolean {
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    return false;
  }
}

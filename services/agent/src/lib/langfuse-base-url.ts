/**
 * The Langfuse host for score writes. The deploy sets `LANGFUSE_BASE_URL`
 * (#15433); keys from one region get a 401 from another.
 */
export function langfuseBaseUrl(): string {
  return (process.env.LANGFUSE_BASE_URL || "https://cloud.langfuse.com").replace(/\/$/, "");
}

/**
 * A comparable cache key for one task in `turbo --dry-run=json` output.
 *
 * A task that uses deferred hashing (`mode: "dependencyOutputs"`, ADR-078) has
 * no key until its dependencies run, so the dry run reports `hash: null` plus a
 * `hashReason`. Fall back to its eagerly hashed input files, so a probe never
 * compares `null` with `null` and reads it as "unchanged".
 *
 * @param {{ taskId: string, hash: string | null, hashReason?: string, inputs?: object }} task
 * @returns {string}
 */
export function fingerprint(task) {
  if (task.hash !== null) return task.hash;
  if (!task.hashReason) throw new Error(`${task.taskId}: hash is null with no hashReason`);
  return `deferred:${JSON.stringify(task.inputs)}`;
}

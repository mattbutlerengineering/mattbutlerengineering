/**
 * Estimated seconds per E2E shard. A test costs its own file's measured seconds
 * per test, so adding a spec cannot change what another file costs (#13935).
 *
 * @param {Array<Array<{ file: string, skipped: boolean }>>} shards
 * @param {{ defaultSecondsPerTest: number, secondsPerTest: Record<string, number> }} durations
 * @returns {number[]}
 */
export function estimateShardSeconds(shards, durations) {
  const { secondsPerTest, defaultSecondsPerTest } = durations;
  const cost = (test) => (test.skipped ? 0 : (secondsPerTest[test.file] ?? defaultSecondsPerTest));
  return shards.map((tests) => tests.reduce((sum, test) => sum + cost(test), 0));
}

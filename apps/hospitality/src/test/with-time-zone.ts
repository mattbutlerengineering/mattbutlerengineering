import { afterAll, beforeAll } from "vitest";

/**
 * Pins the process time zone for the calling test file and restores it afterwards.
 *
 * Node re-reads `process.env.TZ` on assignment, so a test file can choose the zone its
 * assertions depend on. Doing that at module scope never undoes it: today every test file
 * gets its own worker, so the mutation dies with the process, but under a per-worker pool
 * (`domPool: "vmThreads"`) files share one, and the first file to set TZ would decide the
 * zone for every file after it in that worker — neighbours included, which expect the
 * runner's UTC and set nothing. Scoping the change to this file's hooks keeps each file's
 * zone its own.
 *
 * Call it at the top level of a test file, beside the imports it replaces. Pinned by
 * `no-module-scope-timezone.test.ts`.
 */
export function withTimeZone(zone: string): void {
  let previous: string | undefined;

  beforeAll(() => {
    previous = process.env.TZ;
    process.env.TZ = zone;
  });

  afterAll(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
}

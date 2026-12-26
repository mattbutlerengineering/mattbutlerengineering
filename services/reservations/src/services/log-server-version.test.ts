import { describe, it, expect, vi } from "vitest";
import { logServerVersion } from "./log-server-version.js";

function createLog() {
  return { info: vi.fn(), warn: vi.fn() };
}

describe("logServerVersion (#13993)", () => {
  it("logs the version reported by SHOW server_version", async () => {
    const $queryRaw = vi.fn().mockResolvedValue([{ server_version: "17.6" }]);
    const log = createLog();

    await logServerVersion({ $queryRaw }, log);

    expect(String($queryRaw.mock.calls[0]?.[0])).toContain("SHOW server_version");
    expect(log.info).toHaveBeenCalledWith({ serverVersion: "17.6" }, "database server version");
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("warns instead of rejecting when the query fails, without the error message", async () => {
    const error = Object.assign(new Error("postgresql://user:secret@host:5432/postgres"), {
      code: "P1001",
    });
    const log = createLog();

    await expect(
      logServerVersion({ $queryRaw: vi.fn().mockRejectedValue(error) }, log)
    ).resolves.toBeUndefined();

    expect(log.warn).toHaveBeenCalledWith(
      { errorName: "Error", errorCode: "P1001" },
      "could not read database server version"
    );
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain("secret");
    expect(log.info).not.toHaveBeenCalled();
  });
});

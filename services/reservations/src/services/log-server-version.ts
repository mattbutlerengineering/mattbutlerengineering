import type { FastifyBaseLogger } from "fastify";

export interface ServerVersionClient {
  $queryRaw: (query: TemplateStringsArray) => PromiseLike<unknown>;
}

/**
 * Logs the Postgres server version (#13993). Never rejects. The warning carries
 * only the error's name and code: driver messages can name the database host.
 */
export async function logServerVersion(
  client: ServerVersionClient,
  log: Pick<FastifyBaseLogger, "info" | "warn">
): Promise<void> {
  try {
    const rows = (await client.$queryRaw`SHOW server_version`) as Array<{
      server_version: string;
    }>;
    log.info({ serverVersion: rows[0]?.server_version }, "database server version");
  } catch (error) {
    const { name, code } = error as { name?: string; code?: string };
    log.warn({ errorName: name, errorCode: code }, "could not read database server version");
  }
}

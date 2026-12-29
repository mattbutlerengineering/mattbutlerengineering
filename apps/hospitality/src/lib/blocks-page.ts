/** True when the API says the thing itself is gone, so what is on screen no longer exists. */
export function isNotFound(error: unknown): boolean {
  return (error as { statusCode?: unknown } | null)?.statusCode === 404;
}

/**
 * True when a load error must take the place of the page. A refresh that failed in passing must
 * not: the data already on screen stays, and with it whatever staff were typing (#14654).
 */
export function blocksPage(error: unknown, data: unknown): boolean {
  return Boolean(error) && (data === undefined || data === null || isNotFound(error));
}

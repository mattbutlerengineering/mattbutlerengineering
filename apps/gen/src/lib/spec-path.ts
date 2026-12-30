/** API path of one saved spec; the GET is public, for shared permalinks. */
export function specPath(id: string): string {
  return `/api/gen/specs/${encodeURIComponent(id)}`;
}

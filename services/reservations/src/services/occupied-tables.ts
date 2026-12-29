/** Every table a booking or hold takes: its own and the ones joined to it. */
export function occupiedTableIdsOf(row: {
  tableId: string | null;
  combination?: { members: { tableId: string }[] } | null;
}): string[] {
  const ids = new Set<string>();
  if (row.tableId) ids.add(row.tableId);
  for (const member of row.combination?.members ?? []) {
    ids.add(member.tableId);
  }
  return [...ids].sort();
}

/**
 * The table row `bookSlot` re-reads under `FOR SHARE`, for transaction mocks:
 * active, with room for any party a test books.
 */
export const ROOMY_TABLE_ROW = { capacity: 99, minCovers: 1, maxCovers: null, isActive: true };

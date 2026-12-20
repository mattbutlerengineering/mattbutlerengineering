import { outcomeOwnerId } from "./closure-outcome-link.js";
import { prisma } from "./database.js";
import type { ClosureOutcomeSweepStore } from "./closure-outcome-sweeper.js";

const SELECT = {
  id: true,
  dateRuleId: true,
  dateExceptionId: true,
  availabilityBlockId: true,
  reservationId: true,
} as const;

function normalize(row: {
  id: string;
  dateRuleId: string | null;
  dateExceptionId: string | null;
  availabilityBlockId: string | null;
  reservationId: string;
}) {
  return {
    id: row.id,
    dateRuleId: outcomeOwnerId(row),
    reservationId: row.reservationId,
  };
}

/**
 * Reads behind the closure outcome sweeper. Runs through the venue-scoped
 * `prisma`, so the caller must be inside `runWithVenueContext(venueId, …)`
 * (the sweeper is); each query also names `venueId` itself.
 */
export function createPrismaClosureOutcomeSweepStore(): ClosureOutcomeSweepStore {
  return {
    listStuckRefunds: async (venueId, olderThan, limit) => {
      const rows = await prisma.closureOutcome.findMany({
        where: { venueId, refund: "pending", updatedAt: { lt: olderThan } },
        orderBy: { createdAt: "asc" },
        take: limit,
        select: SELECT,
      });
      return rows.map(normalize);
    },
    listStuckNotices: async (venueId, olderThan, limit) => {
      const rows = await prisma.closureOutcome.findMany({
        where: {
          venueId,
          action: { not: "keep_silent" },
          deliveries: { equals: {} },
          createdAt: { lt: olderThan },
        },
        orderBy: { createdAt: "asc" },
        take: limit,
        select: SELECT,
      });
      return rows.map(normalize);
    },
  };
}

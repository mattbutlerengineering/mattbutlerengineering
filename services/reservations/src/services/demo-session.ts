import type { PrismaClient } from "../generated/prisma/index.js";
import { prisma as defaultPrisma } from "./database.js";
import {
  createDemoClone,
  deleteDemoClone,
  newDemoSessionId,
  resetDemoClone,
} from "./demo-venue-clone.js";
import {
  DEMO_SESSION_TTL_MS,
  demoUserSub,
  mintDemoSessionToken,
  type DemoSessionClaims,
} from "./demo-session-token.js";

export interface DemoSessionView {
  readonly token: string;
  readonly sessionId: string;
  readonly venueId: string;
  readonly slug: string;
  readonly expiresAt: string;
}

export async function startDemoSession(
  prisma: PrismaClient = defaultPrisma,
  now: Date = new Date()
): Promise<DemoSessionView> {
  const sessionId = newDemoSessionId();
  const { venueId, slug } = await createDemoClone(prisma, sessionId);
  const expiresAt = new Date(now.getTime() + DEMO_SESSION_TTL_MS);
  await prisma.demoSession.create({
    data: {
      id: sessionId,
      venueId,
      userSub: demoUserSub(sessionId),
      expiresAt,
    },
  });
  const token = mintDemoSessionToken({
    sessionId,
    venueId,
    exp: expiresAt.getTime(),
  });
  return { token, sessionId, venueId, slug, expiresAt: expiresAt.toISOString() };
}

export async function resetDemoSession(
  claims: DemoSessionClaims,
  prisma: PrismaClient = defaultPrisma,
  now: Date = new Date()
): Promise<DemoSessionView | null> {
  const session = await prisma.demoSession.findUnique({ where: { id: claims.sessionId } });
  if (!session || session.venueId !== claims.venueId || session.expiresAt <= now) return null;
  await resetDemoClone(prisma, session.venueId);
  await prisma.demoSession.update({
    where: { id: session.id },
    data: { resetAt: now },
  });
  const token = mintDemoSessionToken({
    sessionId: session.id,
    venueId: session.venueId,
    exp: session.expiresAt.getTime(),
  });
  const venue = await prisma.demoSession.findUnique({ where: { id: session.id } });
  return {
    token,
    sessionId: session.id,
    venueId: session.venueId,
    slug: `demo-${session.id}`,
    expiresAt: (venue?.expiresAt ?? session.expiresAt).toISOString(),
  };
}

export async function sweepExpiredDemoSessions(
  prisma: PrismaClient,
  now: Date = new Date()
): Promise<number> {
  const expired = await prisma.demoSession.findMany({
    where: { expiresAt: { lte: now } },
    select: { id: true, venueId: true },
  });
  for (const session of expired) {
    await deleteDemoClone(prisma, session.venueId);
    await prisma.demoSession.delete({ where: { id: session.id } });
  }
  return expired.length;
}

export async function liveDemoSession(
  prisma: PrismaClient,
  sessionId: string,
  venueId: string,
  now: Date = new Date()
): Promise<boolean> {
  const session = await prisma.demoSession.findUnique({ where: { id: sessionId } });
  return Boolean(session && session.venueId === venueId && session.expiresAt > now);
}

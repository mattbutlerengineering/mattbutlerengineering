import { createHash } from "node:crypto";
import { GUEST_AGENT_TOKEN_MAX_ACTIVE, type CreateGuestAgentTokenRequest } from "@mbe/types";
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/index.js";
import { isAccessToken } from "./access-token.js";
import {
  createGuestAgentTokenService,
  DuplicateGuestAgentConfirmNonceError,
  GuestAgentGuestNotFoundError,
  isGuestAgentToken,
  TooManyGuestAgentTokensError,
  validateMandate,
} from "./guest-agent-token.js";

type TokenRow = {
  id: string;
  venueId: string;
  guestId: string;
  tokenHash: string;
  prefix: string;
  label: string;
  maxPartySize: number;
  maxDepositCents: number;
  shareDietary: boolean;
  allowCancel: boolean;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type AuditRow = {
  id: string;
  tokenId: string;
  venueId: string;
  tool: string;
  confirmNonce: string | null;
  statusCode: number | null;
  createdAt: Date;
};

type GuestRow = { id: string; venueId: string };

const NOW = new Date("2026-12-24T18:00:00.000Z");
const VENUE_A = "venue_a";
const VENUE_B = "venue_b";
const GUEST_A = "guest_a";
const GUEST_B = "guest_b";

const DEFAULT_MINT_INPUT: CreateGuestAgentTokenRequest = {
  label: "My Assistant",
  maxPartySize: 4,
  maxDepositCents: 10_000,
  shareDietary: true,
  allowCancel: false,
};

function fakeClient(opts?: { tokens?: TokenRow[]; audits?: AuditRow[]; guests?: GuestRow[] }) {
  const state = {
    tokens: [...(opts?.tokens ?? [])],
    audits: [...(opts?.audits ?? [])],
    guests: [...(opts?.guests ?? [{ id: GUEST_A, venueId: VENUE_A }])],
    seq: 0,
    auditSeq: 0,
    activeVenueId: null as string | null,
  };

  // Simulated RLS visibility: when app.venue_id is set inside a transaction,
  // only rows matching that venue are visible or writable.
  const visibleTokens = () =>
    state.activeVenueId ? state.tokens.filter((r) => r.venueId === state.activeVenueId) : [];

  const guest = {
    findFirst: vi.fn(async ({ where }: { where: { id: string; venueId: string } }) => {
      const hit = state.guests.find(
        (g) => g.id === where.id && g.venueId === where.venueId && g.venueId === state.activeVenueId
      );
      return hit ? { id: hit.id } : null;
    }),
  };

  const guestAgentToken = {
    count: vi.fn(
      async ({ where }: { where: { venueId: string; guestId: string; revokedAt: null } }) =>
        visibleTokens().filter(
          (r) =>
            r.venueId === where.venueId &&
            r.guestId === where.guestId &&
            r.revokedAt === null &&
            (r.expiresAt === null || r.expiresAt > NOW)
        ).length
    ),
    create: vi.fn(
      async ({
        data,
      }: {
        data: Omit<TokenRow, "id" | "revokedAt" | "lastUsedAt" | "createdAt" | "updatedAt">;
      }) => {
        const row: TokenRow = {
          id: `gat_${++state.seq}`,
          revokedAt: null,
          lastUsedAt: null,
          createdAt: NOW,
          updatedAt: NOW,
          ...data,
        };
        state.tokens.push(row);
        return { ...row };
      }
    ),
    findUnique: vi.fn(async ({ where }: { where: { tokenHash: string } }) => {
      const hit = visibleTokens().find((r) => r.tokenHash === where.tokenHash);
      return hit ? { ...hit } : null;
    }),
    findMany: vi.fn(
      async ({
        where,
        select,
      }: {
        where: { venueId: string; guestId: string };
        select?: Record<string, boolean>;
      }) =>
        visibleTokens()
          .filter((r) => r.venueId === where.venueId && r.guestId === where.guestId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((row) =>
            select
              ? Object.fromEntries(
                  Object.keys(select)
                    .filter((k) => select[k])
                    .map((k) => [k, row[k as keyof TokenRow]])
                )
              : { ...row }
          )
    ),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: {
          id: string;
          venueId: string;
          guestId?: string;
          revokedAt?: null;
          OR?: { lastUsedAt: Date | null | { lt: Date } }[];
        };
        data: { revokedAt?: Date; lastUsedAt?: Date };
      }) => {
        const hit = visibleTokens().filter(
          (r) =>
            r.id === where.id &&
            r.venueId === where.venueId &&
            (where.guestId === undefined || r.guestId === where.guestId) &&
            (where.revokedAt === undefined || r.revokedAt === null) &&
            (where.OR === undefined ||
              where.OR.some((c) =>
                c.lastUsedAt === null
                  ? r.lastUsedAt === null
                  : c.lastUsedAt instanceof Date
                    ? false
                    : r.lastUsedAt !== null && r.lastUsedAt < (c.lastUsedAt as { lt: Date }).lt
              ))
        );
        for (const r of hit) Object.assign(r, data);
        return { count: hit.length };
      }
    ),
  };

  const guestAgentAudit = {
    create: vi.fn(async ({ data }: { data: Omit<AuditRow, "id" | "createdAt"> }) => {
      if (
        data.confirmNonce !== null &&
        state.audits.some((a) => a.confirmNonce === data.confirmNonce)
      ) {
        const err = new Error("Unique constraint failed on confirm_nonce") as Error & {
          code: string;
        };
        err.code = "P2002";
        throw err;
      }
      const row: AuditRow = {
        id: `gaa_${++state.auditSeq}`,
        createdAt: NOW,
        ...data,
      };
      state.audits.push(row);
      return { id: row.id };
    }),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string; venueId: string };
        data: { statusCode: number };
      }) => {
        const hit = state.audits.filter(
          (a) =>
            a.id === where.id && a.venueId === where.venueId && a.venueId === state.activeVenueId
        );
        for (const a of hit) Object.assign(a, data);
        return { count: hit.length };
      }
    ),
    groupBy: vi.fn(async ({ where }: { where: { venueId: string; tokenId: { in: string[] } } }) => {
      const counts = new Map<string, number>();
      for (const a of state.audits) {
        if (
          a.venueId === where.venueId &&
          a.venueId === state.activeVenueId &&
          where.tokenId.in.includes(a.tokenId)
        ) {
          counts.set(a.tokenId, (counts.get(a.tokenId) ?? 0) + 1);
        }
      }
      return [...counts.entries()].map(([tokenId, count]) => ({
        tokenId,
        _count: { _all: count },
      }));
    }),
  };

  const $executeRawUnsafe = vi.fn(async () => 1);
  const $executeRaw = vi.fn(
    async (strings: TemplateStringsArray | string[], ...values: unknown[]) => {
      const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
      if (sql.includes("set_config('app.venue_id'")) {
        state.activeVenueId = String(values[0]);
      }
      return 1;
    }
  );

  const tx = { guest, guestAgentToken, guestAgentAudit, $executeRaw, $executeRawUnsafe };

  const $transaction = vi.fn(async <T>(fn: (c: typeof tx) => Promise<T>): Promise<T> => {
    const prevVenue = state.activeVenueId;
    state.activeVenueId = null;
    try {
      return await fn(tx);
    } finally {
      state.activeVenueId = prevVenue;
    }
  });

  return {
    client: {
      guest,
      guestAgentToken,
      guestAgentAudit,
      $executeRaw,
      $executeRawUnsafe,
      $transaction,
    } as unknown as PrismaClient,
    state,
    guest,
    guestAgentToken,
    guestAgentAudit,
    $executeRaw,
    $executeRawUnsafe,
    $transaction,
  };
}

const makeRow = (over: Partial<TokenRow>): TokenRow => ({
  id: "gat_existing",
  venueId: VENUE_A,
  guestId: GUEST_A,
  tokenHash: "hash_existing",
  prefix: "mbe_gat_xxxx",
  label: "Existing",
  maxPartySize: 4,
  maxDepositCents: 10_000,
  shareDietary: false,
  allowCancel: false,
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

describe("token prefix separation", () => {
  it("recognizes mbe_gat_ for guest tokens and rejects mbe_pat_", () => {
    expect(isGuestAgentToken("mbe_gat_abc")).toBe(true);
    expect(isGuestAgentToken("mbe_pat_abc")).toBe(false);
    expect(isGuestAgentToken("eyJhbGciOiJSUzI1NiJ9.payload.sig")).toBe(false);
  });

  it("ensures staff PAT verifier rejects mbe_gat_ tokens immediately", () => {
    expect(isAccessToken("mbe_gat_abc")).toBe(false);
    expect(isAccessToken("mbe_pat_abc")).toBe(true);
  });
});

describe("guestAgentTokenService.mint", () => {
  it("returns plaintext once and stores only its SHA-256 hash", async () => {
    const { client, state } = fakeClient();
    const minted = await createGuestAgentTokenService(client, () => NOW).mint(
      VENUE_A,
      GUEST_A,
      DEFAULT_MINT_INPUT
    );

    expect(minted.token).toMatch(/^mbe_gat_[A-Za-z0-9_-]{43,}$/);
    expect(state.tokens).toHaveLength(1);
    expect(state.tokens[0]?.tokenHash).toBe(
      createHash("sha256").update(minted.token).digest("hex")
    );
    expect(JSON.stringify(state.tokens[0])).not.toContain(minted.token);
    expect(minted.token.startsWith(minted.prefix)).toBe(true);
    expect(minted).not.toHaveProperty("tokenHash");
    expect(minted).toMatchObject({
      venueId: VENUE_A,
      guestId: GUEST_A,
      label: "My Assistant",
      maxPartySize: 4,
      maxDepositCents: 10_000,
      shareDietary: true,
      allowCancel: false,
      expiresAt: null,
      revokedAt: null,
      lastUsedAt: null,
    });
  });

  it("sets expiresAt from expiresInDays", async () => {
    const { client } = fakeClient();
    const minted = await createGuestAgentTokenService(client, () => NOW).mint(VENUE_A, GUEST_A, {
      ...DEFAULT_MINT_INPUT,
      expiresInDays: 7,
    });
    expect(minted.expiresAt).toBe("2026-12-31T18:00:00.000Z");
  });

  it("refuses minting for a guest belonging to another venue", async () => {
    const { client, guestAgentToken } = fakeClient({
      guests: [{ id: GUEST_B, venueId: VENUE_B }],
    });
    await expect(
      createGuestAgentTokenService(client, () => NOW).mint(VENUE_A, GUEST_B, DEFAULT_MINT_INPUT)
    ).rejects.toBeInstanceOf(GuestAgentGuestNotFoundError);
    expect(guestAgentToken.create).not.toHaveBeenCalled();
  });

  it("sets RLS role, venue context, and advisory lock before counting and creating", async () => {
    const { client, guest, guestAgentToken, $executeRaw, $executeRawUnsafe, $transaction } =
      fakeClient();

    await createGuestAgentTokenService(client, () => NOW).mint(
      VENUE_A,
      GUEST_A,
      DEFAULT_MINT_INPUT
    );

    expect($transaction).toHaveBeenCalledTimes(1);
    expect($executeRawUnsafe).toHaveBeenCalledWith('SET LOCAL ROLE "app_reservations"');

    const roleOrder = $executeRawUnsafe.mock.invocationCallOrder[0]!;
    const venueOrder = $executeRaw.mock.invocationCallOrder[0]!;
    const lockOrder = $executeRaw.mock.invocationCallOrder[1]!;
    const guestOrder = guest.findFirst.mock.invocationCallOrder[0]!;
    const countOrder = guestAgentToken.count.mock.invocationCallOrder[0]!;
    const createOrder = guestAgentToken.create.mock.invocationCallOrder[0]!;

    expect(roleOrder).toBeLessThan(venueOrder);
    expect(venueOrder).toBeLessThan(lockOrder);
    expect(lockOrder).toBeLessThan(guestOrder);
    expect(guestOrder).toBeLessThan(countOrder);
    expect(countOrder).toBeLessThan(createOrder);

    const [lockSql, ...lockParams] = $executeRaw.mock.calls[1] as [
      TemplateStringsArray | string[],
      ...unknown[],
    ];
    expect(Array.isArray(lockSql) ? lockSql.join("?") : String(lockSql)).toContain(
      "pg_advisory_xact_lock"
    );
    expect(lockParams).toContain(`guest_agent_token_mint:${VENUE_A}:${GUEST_A}`);
  });

  it("rejects when a guest already holds the maximum active tokens", async () => {
    const tokens = Array.from({ length: GUEST_AGENT_TOKEN_MAX_ACTIVE }, (_, i) =>
      makeRow({ id: `gat_${i}` })
    );
    const { client, guestAgentToken } = fakeClient({ tokens });
    await expect(
      createGuestAgentTokenService(client, () => NOW).mint(VENUE_A, GUEST_A, DEFAULT_MINT_INPUT)
    ).rejects.toBeInstanceOf(TooManyGuestAgentTokensError);
    expect(guestAgentToken.create).not.toHaveBeenCalled();
  });

  it("does not count revoked, expired, or other-guest tokens toward the cap", async () => {
    const tokens = [
      ...Array.from({ length: GUEST_AGENT_TOKEN_MAX_ACTIVE - 1 }, (_, i) =>
        makeRow({ id: `gat_${i}` })
      ),
      makeRow({ id: "revoked", revokedAt: NOW }),
      makeRow({ id: "expired", expiresAt: new Date("2026-01-01T00:00:00.000Z") }),
      makeRow({ id: "other_guest", guestId: GUEST_B }),
      makeRow({ id: "other_venue", venueId: VENUE_B }),
    ];
    const { client } = fakeClient({ tokens });
    await expect(
      createGuestAgentTokenService(client, () => NOW).mint(VENUE_A, GUEST_A, DEFAULT_MINT_INPUT)
    ).resolves.toBeTruthy();
  });

  it("prevents concurrent mints from exceeding the cap when serialized by the advisory lock", async () => {
    const existing = Array.from({ length: GUEST_AGENT_TOKEN_MAX_ACTIVE - 1 }, (_, i) =>
      makeRow({ id: `gat_${i}` })
    );
    const fake = fakeClient({ tokens: existing });
    fake.$executeRaw.mockImplementation(
      async (strings: TemplateStringsArray | string[], ...values: unknown[]) => {
        const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
        if (sql.includes("set_config('app.venue_id'")) {
          fake.state.activeVenueId = String(values[0]);
          return 1;
        }
        if (sql.includes("pg_advisory_xact_lock")) {
          // Simulate a competing transaction finishing its insert just before we acquire the lock.
          if (fake.state.tokens.length === GUEST_AGENT_TOKEN_MAX_ACTIVE - 1) {
            fake.state.tokens.push(makeRow({ id: "raced_winner" }));
          }
          return 1;
        }
        return 1;
      }
    );

    await expect(
      createGuestAgentTokenService(fake.client, () => NOW).mint(
        VENUE_A,
        GUEST_A,
        DEFAULT_MINT_INPUT
      )
    ).rejects.toBeInstanceOf(TooManyGuestAgentTokensError);
    expect(fake.guestAgentToken.create).not.toHaveBeenCalled();
  });
});

describe("guestAgentTokenService.verify", () => {
  it("immediately rejects staff PATs and non-gat values without querying the DB", async () => {
    const { client, $transaction, guestAgentToken } = fakeClient();
    const svc = createGuestAgentTokenService(client, () => NOW);

    await expect(svc.verify(VENUE_A, "mbe_pat_stafftoken")).resolves.toEqual({
      ok: false,
      reason: "INVALID_PREFIX",
    });
    await expect(svc.verify(VENUE_A, "not-a-token")).resolves.toEqual({
      ok: false,
      reason: "INVALID_PREFIX",
    });
    expect($transaction).not.toHaveBeenCalled();
    expect(guestAgentToken.findUnique).not.toHaveBeenCalled();
  });

  it("verifies a live token and stamps lastUsedAt at most once a minute", async () => {
    const { client, state, guestAgentToken } = fakeClient();
    const minted = await createGuestAgentTokenService(client, () => NOW).mint(
      VENUE_A,
      GUEST_A,
      DEFAULT_MINT_INPUT
    );

    const at = (ms: number) =>
      createGuestAgentTokenService(client, () => new Date(NOW.getTime() + ms));

    const first = await at(0).verify(VENUE_A, minted.token);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.token.id).toBe(minted.id);
      expect(first.token.lastUsedAt).toBe(NOW.toISOString());
    }
    expect(state.tokens[0]?.lastUsedAt).toEqual(NOW);
    guestAgentToken.updateMany.mockClear();

    await at(30_000).verify(VENUE_A, minted.token);
    expect(guestAgentToken.updateMany).not.toHaveBeenCalled();
    expect(state.tokens[0]?.lastUsedAt).toEqual(NOW);

    await at(61_000).verify(VENUE_A, minted.token);
    expect(guestAgentToken.updateMany).toHaveBeenCalledTimes(1);
    expect(state.tokens[0]?.lastUsedAt).toEqual(new Date(NOW.getTime() + 61_000));
  });

  it("returns explicit reasons for revoked, expired, and unknown tokens", async () => {
    const { client, state } = fakeClient();
    const svc = createGuestAgentTokenService(client, () => NOW);
    const revocable = await svc.mint(VENUE_A, GUEST_A, DEFAULT_MINT_INPUT);
    const expiring = await svc.mint(VENUE_A, GUEST_A, {
      ...DEFAULT_MINT_INPUT,
      label: "short",
      expiresInDays: 1,
    });

    await expect(svc.verify(VENUE_A, "mbe_gat_does_not_exist")).resolves.toEqual({
      ok: false,
      reason: "NOT_FOUND",
    });

    state.tokens[0]!.revokedAt = NOW;
    await expect(svc.verify(VENUE_A, revocable.token)).resolves.toEqual({
      ok: false,
      reason: "REVOKED",
    });

    const later = new Date(NOW.getTime() + 2 * 24 * 60 * 60 * 1000);
    await expect(
      createGuestAgentTokenService(client, () => later).verify(VENUE_A, expiring.token)
    ).resolves.toEqual({
      ok: false,
      reason: "EXPIRED",
    });
  });

  it("isolates tokens across venues under RLS (no cross-venue leak)", async () => {
    const { client } = fakeClient({
      guests: [
        { id: GUEST_A, venueId: VENUE_A },
        { id: GUEST_B, venueId: VENUE_B },
      ],
    });
    const svc = createGuestAgentTokenService(client, () => NOW);
    const mintedA = await svc.mint(VENUE_A, GUEST_A, DEFAULT_MINT_INPUT);

    await expect(svc.verify(VENUE_B, mintedA.token)).resolves.toEqual({
      ok: false,
      reason: "NOT_FOUND",
    });
    await expect(svc.revoke(VENUE_B, GUEST_A, mintedA.id)).resolves.toBe(false);
  });
});

describe("guestAgentTokenService.revoke", () => {
  it("revokes only the matching guest and venue token once", async () => {
    const { client, state } = fakeClient();
    const svc = createGuestAgentTokenService(client, () => NOW);
    const minted = await svc.mint(VENUE_A, GUEST_A, DEFAULT_MINT_INPUT);

    await expect(svc.revoke(VENUE_A, GUEST_B, minted.id)).resolves.toBe(false);
    expect(state.tokens[0]?.revokedAt).toBeNull();

    await expect(svc.revoke(VENUE_A, GUEST_A, minted.id)).resolves.toBe(true);
    expect(state.tokens[0]?.revokedAt).toEqual(NOW);

    await expect(svc.revoke(VENUE_A, GUEST_A, minted.id)).resolves.toBe(false);
  });
});

describe("guestAgentTokenService.list", () => {
  it("lists active and revoked tokens with audit counts and never selects tokenHash", async () => {
    const older = new Date("2026-12-23T18:00:00.000Z");
    const { client, guestAgentToken } = fakeClient({
      tokens: [
        makeRow({ id: "gat_active", createdAt: NOW }),
        makeRow({ id: "gat_revoked", createdAt: older, revokedAt: NOW }),
        makeRow({ id: "gat_other_guest", guestId: GUEST_B }),
        makeRow({ id: "gat_other_venue", venueId: VENUE_B }),
      ],
      audits: [
        {
          id: "a1",
          tokenId: "gat_active",
          venueId: VENUE_A,
          tool: "book",
          confirmNonce: null,
          statusCode: 201,
          createdAt: NOW,
        },
        {
          id: "a2",
          tokenId: "gat_active",
          venueId: VENUE_A,
          tool: "cancel",
          confirmNonce: null,
          statusCode: 200,
          createdAt: NOW,
        },
        {
          id: "a3",
          tokenId: "gat_active",
          venueId: VENUE_B,
          tool: "book",
          confirmNonce: null,
          statusCode: 200,
          createdAt: NOW,
        },
      ],
    });
    const svc = createGuestAgentTokenService(client, () => NOW);

    const listed = await svc.list(VENUE_A, GUEST_A);

    expect(
      listed.map((t) => ({ id: t.id, auditCount: t.auditCount, revokedAt: t.revokedAt }))
    ).toEqual([
      { id: "gat_active", auditCount: 2, revokedAt: null },
      { id: "gat_revoked", auditCount: 0, revokedAt: NOW.toISOString() },
    ]);
    for (const item of listed) {
      expect(item).not.toHaveProperty("tokenHash");
      expect(item).not.toHaveProperty("token");
    }
    expect(guestAgentToken.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.not.objectContaining({ tokenHash: true }),
      })
    );
  });

  it("returns [] without querying audits when guest has no tokens", async () => {
    const { client, guestAgentAudit } = fakeClient();
    const svc = createGuestAgentTokenService(client, () => NOW);

    await expect(svc.list(VENUE_A, GUEST_A)).resolves.toEqual([]);
    expect(guestAgentAudit.groupBy).not.toHaveBeenCalled();
  });
});

describe("guestAgentTokenService.recordAudit", () => {
  it("inserts zero-PII audit rows and rejects replayed confirmNonce", async () => {
    const { client, state } = fakeClient();
    const svc = createGuestAgentTokenService(client, () => NOW);

    const id = await svc.recordAudit({
      tokenId: "gat_1",
      venueId: VENUE_A,
      tool: "create_reservation",
      confirmNonce: "nonce-123",
    });
    expect(id).toBe("gaa_1");
    await svc.recordAuditStatus(VENUE_A, id, 201);
    expect(state.audits[0]?.statusCode).toBe(201);

    await expect(
      svc.recordAudit({
        tokenId: "gat_1",
        venueId: VENUE_A,
        tool: "create_reservation",
        confirmNonce: "nonce-123",
      })
    ).rejects.toBeInstanceOf(DuplicateGuestAgentConfirmNonceError);
  });

  it("releases a confirmNonce so a refused attempt can be retried", async () => {
    const { client, state } = fakeClient();
    const svc = createGuestAgentTokenService(client, () => NOW);

    const id = await svc.recordAudit({
      tokenId: "gat_1",
      venueId: VENUE_A,
      tool: "confirm_booking",
      confirmNonce: "nonce-retry",
    });
    await svc.releaseConfirmNonce(VENUE_A, id, 402);

    expect(state.audits[0]?.confirmNonce).toBeNull();
    expect(state.audits[0]?.statusCode).toBe(402);

    const retriedId = await svc.recordAudit({
      tokenId: "gat_1",
      venueId: VENUE_A,
      tool: "confirm_booking",
      confirmNonce: "nonce-retry",
    });
    expect(retriedId).toBe("gaa_2");
  });
});

describe("validateMandate", () => {
  const mandate = {
    maxPartySize: 4,
    maxDepositCents: 15_000,
    shareDietary: false,
    allowCancel: false,
  };

  it("allows actions within mandate limits", () => {
    expect(validateMandate(mandate, { partySize: 4, depositCents: 15_000 })).toEqual({ ok: true });
    expect(validateMandate({ ...mandate, allowCancel: true }, { cancel: true })).toEqual({
      ok: true,
    });
  });

  it("rejects partySize exceeding maxPartySize", () => {
    expect(validateMandate(mandate, { partySize: 5 })).toMatchObject({
      ok: false,
      reason: "PARTY_SIZE_EXCEEDED",
    });
  });

  it("rejects depositCents exceeding maxDepositCents", () => {
    expect(validateMandate(mandate, { depositCents: 15_001 })).toMatchObject({
      ok: false,
      reason: "DEPOSIT_EXCEEDED",
    });
  });

  it("rejects cancel when allowCancel is false", () => {
    expect(validateMandate(mandate, { cancel: true })).toMatchObject({
      ok: false,
      reason: "CANCEL_NOT_ALLOWED",
    });
  });
});

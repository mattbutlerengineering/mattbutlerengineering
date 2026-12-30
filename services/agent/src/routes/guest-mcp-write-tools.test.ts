import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import type { VerifiedGuestAgentToken } from "@mbe/types";
import { GUEST_MCP_PATH, guestMcpRoutes } from "./guest-mcp.js";
import { GUEST_MCP_WRITE_TOOL_NAMES, type GuestMcpWriteClient } from "./guest-mcp-write-tools.js";
import { signConfirm } from "./mcp-confirm.js";
import { unwrapMcpResult } from "./mcp-result.js";

const gat = (name: string) => `mbe_gat_${name.padEnd(43, "x")}`;
const BEARER = gat("write");

const makeToken = (
  overrides: Partial<VerifiedGuestAgentToken["scopes"]> = {}
): VerifiedGuestAgentToken => ({
  tokenId: "tok_guest_w",
  venueId: "venue_a",
  venueSlug: "the-oak-table",
  guestId: "guest_a",
  prefix: "mbe_gat_writ",
  label: "Write Assistant",
  scopes: {
    maxPartySize: 4,
    maxDepositCents: 10_000,
    shareDietary: false,
    allowCancel: false,
    ...overrides,
  },
});

const parseMcpBody = (body: string): Record<string, unknown> => {
  const trimmed = body.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed) as Record<string, unknown>;
  const dataLine = trimmed.split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) throw new Error(`Unexpected MCP response body: ${body}`);
  return JSON.parse(dataLine.slice("data: ".length)) as Record<string, unknown>;
};

interface ToolResult {
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
}

const callTool = async (
  app: FastifyInstance,
  name: string,
  args: Record<string, unknown>
): Promise<ToolResult> => {
  const res = await app.inject({
    method: "POST",
    url: GUEST_MCP_PATH,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${BEARER}`,
    },
    payload: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
  });
  expect(res.statusCode).toBe(200);
  const rpc = parseMcpBody(res.body) as { result: ToolResult };
  return rpc.result;
};

const listTools = async (app: FastifyInstance) => {
  const res = await app.inject({
    method: "POST",
    url: GUEST_MCP_PATH,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${BEARER}`,
    },
    payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  const rpc = parseMcpBody(res.body) as {
    result: {
      tools: Array<{
        name: string;
        inputSchema: { type: string; additionalProperties?: boolean };
      }>;
    };
  };
  return rpc.result.tools;
};

const parseResult = (result: ToolResult) =>
  unwrapMcpResult(result.content[0]!.text) as Record<string, unknown>;

describe("guest MCP write tools (#13693)", () => {
  let app: FastifyInstance;
  let currentToken: VerifiedGuestAgentToken;
  let currentNow: number;
  let usedNonces: Set<string>;
  const venueTimeZone = vi.fn(async (_slug: string): Promise<string | null> => "Pacific/Auckland");
  let auditLog: Array<{ tool: string; statusCode: number; confirmNonce?: string | null }>;
  let client: {
    createHold: ReturnType<typeof vi.fn<GuestMcpWriteClient["createHold"]>>;
    confirmHold: ReturnType<typeof vi.fn<GuestMcpWriteClient["confirmHold"]>>;
    previewReservation: ReturnType<typeof vi.fn<GuestMcpWriteClient["previewReservation"]>>;
    modifyOrCancelReservation: ReturnType<
      typeof vi.fn<GuestMcpWriteClient["modifyOrCancelReservation"]>
    >;
    createSlotAlert: ReturnType<typeof vi.fn<GuestMcpWriteClient["createSlotAlert"]>>;
    recordAudit: ReturnType<typeof vi.fn<GuestMcpWriteClient["recordAudit"]>>;
  };

  beforeEach(async () => {
    currentToken = makeToken();
    currentNow = Date.parse("2026-12-25T12:00:00.000Z");
    usedNonces = new Set();
    auditLog = [];

    client = {
      createHold: vi.fn(async (_bearer, input) => {
        auditLog.push({ tool: "preview_and_hold", statusCode: 201 });
        return {
          ok: true as const,
          status: 201,
          data: {
            hold: {
              id: "hold_1",
              venueId: "venue_a",
              tableId: "table_1",
              date: input.date,
              startTime: input.time,
              endTime: "2026-12-30T21:00:00.000Z",
              partySize: input.partySize,
              sessionId: "secret-session-id",
              expiresAt: new Date(currentNow + 10 * 60_000).toISOString(),
              createdAt: new Date(currentNow).toISOString(),
            },
            sessionId: "secret-session-id",
            estimatedDepositCents: 4_000,
            upgradeFeeCents: 0,
            totalDepositCents: 4_000,
            currencyCode: "USD",
            freeCancellationHours: 24,
            lateCancellationFeePercent: 50,
            noShowFeePercent: 100,
          },
        };
      }),
      confirmHold: vi.fn(async (_bearer, input) => {
        if (usedNonces.has(input.confirmNonce)) {
          return {
            ok: false as const,
            status: 409,
            code: "CONFIRM_NONCE_REUSED",
            error: "This confirmation was already used.",
          };
        }
        usedNonces.add(input.confirmNonce);
        auditLog.push({
          tool: "confirm_booking",
          statusCode: 201,
          confirmNonce: input.confirmNonce,
        });
        const dietaryShared = currentToken.scopes.shareDietary;
        return {
          ok: true as const,
          status: 201,
          data: {
            reservation: {
              id: "res_new",
              venueId: "venue_a",
              guestId: "guest_a",
              date: "2026-12-30",
              startTime: "2026-12-30T19:00:00.000Z",
              endTime: "2026-12-30T21:00:00.000Z",
              partySize: 2,
              status: "CONFIRMED",
              notes: dietaryShared ? "Dietary restrictions: gluten-free" : null,
            },
            dietaryShared,
            ...(dietaryShared ? { dietaryRestrictions: ["gluten-free"] } : {}),
          },
        };
      }),
      previewReservation: vi.fn(async (_bearer, reservationId, input) => {
        auditLog.push({ tool: "modify_or_cancel_reservation", statusCode: 200 });
        return {
          ok: true as const,
          status: 200,
          data: {
            action: input.action,
            reservation: {
              id: reservationId,
              venueId: "venue_a",
              guestId: "guest_a",
              date: "2026-12-30",
              startTime: "2026-12-30T19:00:00.000Z",
              endTime: "2026-12-30T21:00:00.000Z",
              partySize: 2,
              status: "CONFIRMED",
            },
            ...(input.action === "cancel"
              ? {
                  cancellationFee: {
                    feeType: "late" as const,
                    feeAmountCents: 2_500,
                    refundAmountCents: 2_500,
                    depositAction: "refund_partial" as const,
                    depositAmountCents: 5_000,
                    depositStatus: "held",
                    currencyCode: "USD",
                    freeCancellationHours: 24,
                  },
                }
              : {}),
          },
        };
      }),
      modifyOrCancelReservation: vi.fn(async (_bearer, reservationId, input) => {
        if (usedNonces.has(input.confirmNonce)) {
          return {
            ok: false as const,
            status: 409,
            code: "CONFIRM_NONCE_REUSED",
            error: "This confirmation was already used.",
          };
        }
        usedNonces.add(input.confirmNonce);
        auditLog.push({
          tool: "modify_or_cancel_reservation",
          statusCode: 200,
          confirmNonce: input.confirmNonce,
        });
        return {
          ok: true as const,
          status: 200,
          data: {
            action: input.action,
            reservation: {
              id: reservationId,
              venueId: "venue_a",
              guestId: "guest_a",
              date: "2026-12-30",
              startTime: "2026-12-30T19:00:00.000Z",
              endTime: "2026-12-30T21:00:00.000Z",
              partySize: input.partySize ?? 2,
              status: input.action === "cancel" ? "CANCELLED" : "CONFIRMED",
            },
          },
        };
      }),
      createSlotAlert: vi.fn(async (_bearer, input) => {
        auditLog.push({ tool: "join_slot_alert", statusCode: 201 });
        return {
          ok: true as const,
          status: 201,
          data: {
            id: "alert_1",
            date: input.date,
            windowStartMin: input.windowStartMin,
            windowEndMin: input.windowEndMin,
            partySize: input.partySize,
            status: "WAITING",
            deduplicated: false,
            createdAt: new Date(currentNow).toISOString(),
          },
        };
      }),
      recordAudit: vi.fn(async (_bearer, input) => {
        auditLog.push({ tool: input.tool, statusCode: input.statusCode, confirmNonce: null });
      }),
    };

    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: false });
    await app.register(guestMcpRoutes, {
      verifyToken: async () => ({ ok: true, token: currentToken }),
      writeDeps: { client, now: () => currentNow, venueTimeZone },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it("registers all 4 write tools with strict input schemas", async () => {
    const tools = await listTools(app);
    for (const name of GUEST_MCP_WRITE_TOOL_NAMES) {
      const tool = tools.find((t) => t.name === name);
      expect(tool).toBeDefined();
      expect(tool?.inputSchema.type).toBe("object");
      expect(tool?.inputSchema.additionalProperties).toBe(false);
    }
  });

  it("preview_and_hold creates a hold, hides sessionId, returns signed confirmNonce, and enforces mandates with audit", async () => {
    const overParty = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 5,
    });
    expect(overParty.isError).toBe(true);
    expect(parseResult(overParty).code).toBe("PARTY_SIZE_EXCEEDED");
    expect(client.createHold).not.toHaveBeenCalled();
    expect(client.recordAudit).toHaveBeenCalledWith(BEARER, {
      tool: "preview_and_hold",
      statusCode: 403,
    });

    const badDate = await callTool(app, "preview_and_hold", {
      date: "2026-02-30",
      time: "2026-02-30T19:00:00.000Z",
      partySize: 2,
    });
    expect(badDate.isError).toBe(true);
    expect(parseResult(badDate).code).toBe("INVALID_DATE");

    currentToken = makeToken({ maxDepositCents: 3_000 });
    const overDeposit = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 2,
    });
    expect(overDeposit.isError).toBe(true);
    expect(parseResult(overDeposit).code).toBe("DEPOSIT_EXCEEDED");

    currentToken = makeToken({ maxDepositCents: 10_000 });
    const ok = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 2,
    });
    expect(ok.isError).toBeFalsy();
    const body = parseResult(ok);
    expect(body.status).toBe("preview");
    expect(typeof body.confirmNonce).toBe("string");
    expect(JSON.stringify(body)).not.toContain("secret-session-id");
    // Auckland is UTC+13 in December (#14587).
    expect(body.preview).toMatchObject({
      ianaTimezone: "Pacific/Auckland",
      localTime: "08:00",
      localEndTime: "10:00",
      // The amount as guests read it, beside the minor-unit count (#14600).
      totalDepositCents: 4_000,
      totalDeposit: "40.00",
    });
  });

  it("preview_and_hold has the assistant say a table upgrade fee is charged when the guest dines (#14805)", async () => {
    const preview = async (upgradeFeeCents: number) => {
      const createHold = client.createHold;
      client.createHold = vi.fn(async (bearer, input) => {
        const held = await createHold(bearer, input);
        return held.ok ? { ...held, data: { ...held.data, upgradeFeeCents } } : held;
      });
      return parseResult(
        await callTool(app, "preview_and_hold", {
          date: "2026-12-30",
          time: "2026-12-30T19:00:00.000Z",
          partySize: 2,
        })
      );
    };
    const upgraded = await preview(1_500);
    expect(upgraded.preview).toMatchObject({ upgradeFee: "15.00" });
    expect(upgraded.next).toMatch(/upgradeFee is charged to their card when they dine/);
    expect((await preview(0)).next).not.toMatch(/upgradeFee/);
  });

  describe("booking times on the venue's clock (#14890)", () => {
    const LOCAL = { localTime: "08:00", localEndTime: "10:00" };

    const confirmBooking = async () => {
      const held = await callTool(app, "preview_and_hold", {
        date: "2026-12-30",
        time: "2026-12-30T19:00:00.000Z",
        partySize: 2,
      });
      return parseResult(
        await callTool(app, "confirm_booking", {
          confirmNonce: String(parseResult(held).confirmNonce),
        })
      );
    };

    it("gives them for a booking just made", async () => {
      const body = await confirmBooking();
      expect(body).toMatchObject({ status: "confirmed", ianaTimezone: "Pacific/Auckland" });
      expect(body.reservation).toMatchObject(LOCAL);
    });

    it("gives them in the preview of a move and once it is made", async () => {
      const defaultPreview = client.previewReservation.getMockImplementation()!;
      client.previewReservation.mockImplementation(async (...args) => {
        const res = await defaultPreview(...args);
        return res.ok
          ? {
              ...res,
              data: {
                ...res.data,
                proposedChanges: {
                  date: "2026-12-30",
                  startTime: "2026-12-30T20:00:00.000Z",
                  endTime: "2026-12-30T22:00:00.000Z",
                },
              },
            }
          : res;
      });
      const preview = parseResult(
        await callTool(app, "modify_or_cancel_reservation", {
          reservationId: "res_1",
          action: "modify",
        })
      );
      expect(preview.preview).toMatchObject({
        ianaTimezone: "Pacific/Auckland",
        reservation: LOCAL,
        proposedChanges: { localTime: "09:00", localEndTime: "11:00" },
      });

      const done = parseResult(
        await callTool(app, "modify_or_cancel_reservation", {
          reservationId: "res_1",
          action: "modify",
          confirmNonce: String(preview.confirmNonce),
        })
      );
      expect(done).toMatchObject({
        status: "modified",
        ianaTimezone: "Pacific/Auckland",
        reservation: LOCAL,
      });
    });

    it("adds no times to a change that keeps the slot", async () => {
      const defaultPreview = client.previewReservation.getMockImplementation()!;
      client.previewReservation.mockImplementation(async (...args) => {
        const res = await defaultPreview(...args);
        return res.ok
          ? { ...res, data: { ...res.data, proposedChanges: { notes: "Window" } } }
          : res;
      });
      const { preview } = parseResult(
        await callTool(app, "modify_or_cancel_reservation", {
          reservationId: "res_1",
          action: "modify",
          notes: "Window",
        })
      );
      expect(preview).toMatchObject({ proposedChanges: { notes: "Window" } });
      expect((preview as { proposedChanges: object }).proposedChanges).not.toHaveProperty(
        "localTime"
      );
    });

    it("still confirms when the venue's zone can't be read", async () => {
      venueTimeZone.mockResolvedValueOnce("Pacific/Auckland").mockRejectedValueOnce(new Error("x"));
      const body = await confirmBooking();
      expect(body.status).toBe("confirmed");
      expect(body.reservation).not.toHaveProperty("localTime");
    });
  });

  it("preview_and_hold refuses a time that is not an ISO datetime with 400 and audit", async () => {
    const res = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "7pm",
      partySize: 2,
    });

    expect(res.isError).toBe(true);
    expect(parseResult(res)).toMatchObject({ status: 400, code: "INVALID_TIME" });
    expect(client.createHold).not.toHaveBeenCalled();
    expect(client.recordAudit).toHaveBeenCalledWith(BEARER, {
      tool: "preview_and_hold",
      statusCode: 400,
    });
  });

  it("confirm_booking confirms with source=guest_agent, gates dietary by shareDietary, and blocks replay/tampered/expired/missing nonces", async () => {
    const preview = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 2,
      notes: "Window seat please",
    });
    const nonce = String(parseResult(preview).confirmNonce);

    // Caller-supplied venueId/guestId rejected by .strict().
    const injected = await callTool(app, "confirm_booking", {
      confirmNonce: nonce,
      venueId: "venue_evil",
    });
    expect(injected.isError).toBe(true);

    // Tampered nonce refused + audited.
    const tampered = await callTool(app, "confirm_booking", {
      confirmNonce: `${nonce}x`,
    });
    expect(tampered.isError).toBe(true);
    expect(parseResult(tampered).code).toBe("CONFIRM_NONCE_INVALID");
    expect(client.recordAudit).toHaveBeenCalledWith(BEARER, {
      tool: "confirm_booking",
      statusCode: 400,
    });

    // Wrong tool nonce refused + audited.
    const wrongTool = signConfirm(
      BEARER,
      { tool: "modify_or_cancel_reservation", venueId: "venue_a", input: { guestId: "guest_a" } },
      currentNow
    );
    const crossTool = await callTool(app, "confirm_booking", {
      confirmNonce: wrongTool.confirmToken,
    });
    expect(crossTool.isError).toBe(true);
    expect(parseResult(crossTool).code).toBe("CONFIRM_NONCE_INVALID");

    // shareDietary=false omits dietary preferences.
    const confirmedNoDiet = await callTool(app, "confirm_booking", { confirmNonce: nonce });
    expect(confirmedNoDiet.isError).toBeFalsy();
    expect(parseResult(confirmedNoDiet)).toMatchObject({
      status: "confirmed",
      source: "guest_agent",
      dietaryShared: false,
    });
    expect(parseResult(confirmedNoDiet).dietaryRestrictions).toBeUndefined();

    // Replaying the exact same confirmNonce is rejected with 409.
    const replay = await callTool(app, "confirm_booking", { confirmNonce: nonce });
    expect(replay.isError).toBe(true);
    expect(parseResult(replay).code).toBe("CONFIRM_NONCE_REUSED");

    // Expired nonce refused + audited.
    const preview2 = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 2,
    });
    const nonce2 = String(parseResult(preview2).confirmNonce);
    currentNow += 6 * 60_000;
    const expired = await callTool(app, "confirm_booking", { confirmNonce: nonce2 });
    expect(expired.isError).toBe(true);
    expect(parseResult(expired).code).toBe("CONFIRM_NONCE_EXPIRED");
    expect(client.recordAudit).toHaveBeenCalledWith(BEARER, {
      tool: "confirm_booking",
      statusCode: 410,
    });

    // shareDietary=true attaches dietary restrictions.
    currentToken = makeToken({ shareDietary: true });
    const preview3 = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 2,
    });
    const confirmedDiet = await callTool(app, "confirm_booking", {
      confirmNonce: String(parseResult(preview3).confirmNonce),
    });
    expect(confirmedDiet.isError).toBeFalsy();
    expect(parseResult(confirmedDiet)).toMatchObject({
      dietaryShared: true,
      dietaryRestrictions: ["gluten-free"],
    });
  });

  it.each([
    ["no answer", { ok: false, status: 503, error: "Couldn't reach it." }, "OUTCOME_UNKNOWN"],
    ["a refusal", { ok: false, status: 409, code: "SLOT_TAKEN", error: "Taken." }, "SLOT_TAKEN"],
  ] as const)("reports %s to a confirm for what it is (#14601)", async (_name, answer, code) => {
    currentToken = makeToken({ allowCancel: true });
    vi.mocked(client.confirmHold).mockResolvedValueOnce(answer);
    vi.mocked(client.modifyOrCancelReservation).mockResolvedValueOnce(answer);
    const held = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 2,
    });
    const cancel = { reservationId: "res_1", action: "cancel" };
    const previewed = await callTool(app, "modify_or_cancel_reservation", cancel);

    const booked = await callTool(app, "confirm_booking", {
      confirmNonce: parseResult(held).confirmNonce,
    });
    const cancelled = await callTool(app, "modify_or_cancel_reservation", {
      ...cancel,
      confirmNonce: parseResult(previewed).confirmNonce,
    });

    for (const result of [booked, cancelled]) {
      expect(result.isError).toBe(true);
      expect(parseResult(result).code).toBe(code);
    }
  });

  it("confirm_booking surfaces expired hold refusal cleanly", async () => {
    const preview = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 2,
    });
    client.confirmHold.mockResolvedValueOnce({
      ok: false,
      status: 410,
      code: "HOLD_EXPIRED",
      error: "That reservation hold has expired.",
    });

    const res = await callTool(app, "confirm_booking", {
      confirmNonce: String(parseResult(preview).confirmNonce),
    });
    expect(res.isError).toBe(true);
    expect(parseResult(res)).toMatchObject({ status: 410, code: "HOLD_EXPIRED" });
  });

  it("confirm_booking relays the hosted checkout link when a deposit needs the browser (#13694)", async () => {
    const preview = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T19:00:00.000Z",
      partySize: 2,
    });
    client.confirmHold.mockResolvedValueOnce({
      ok: false,
      status: 402,
      code: "DEPOSIT_CHECKOUT_REQUIRED",
      error: "Pay the deposit and finish the booking through the hosted checkout link.",
      checkoutUrl: "https://book.example.test/book/oak/checkout?holdId=hold_1#session=s",
    });

    const res = await callTool(app, "confirm_booking", {
      confirmNonce: String(parseResult(preview).confirmNonce),
    });
    expect(res.isError).toBe(true);
    expect(parseResult(res)).toMatchObject({
      status: 402,
      code: "DEPOSIT_CHECKOUT_REQUIRED",
      checkoutUrl: "https://book.example.test/book/oak/checkout?holdId=hold_1#session=s",
    });
    expect(JSON.stringify(parseResult(res))).not.toMatch(/card|pan|cvc/i);
  });

  it("modify_or_cancel_reservation enforces allowCancel, previews cancellation fee, and executes with single-use confirmNonce", async () => {
    const refused = await callTool(app, "modify_or_cancel_reservation", {
      reservationId: "res_1",
      action: "cancel",
    });
    expect(refused.isError).toBe(true);
    expect(parseResult(refused).code).toBe("CANCEL_NOT_ALLOWED");
    expect(client.previewReservation).not.toHaveBeenCalled();
    expect(client.recordAudit).toHaveBeenCalledWith(BEARER, {
      tool: "modify_or_cancel_reservation",
      statusCode: 403,
    });

    currentToken = makeToken({ allowCancel: true });
    const preview = await callTool(app, "modify_or_cancel_reservation", {
      reservationId: "res_1",
      action: "cancel",
      reason: "Plans changed",
    });
    expect(preview.isError).toBeFalsy();
    const previewData = parseResult(preview);
    expect(previewData.preview).toMatchObject({
      cancellationFee: { feeType: "late", feeAmountCents: 2_500, feeAmount: "25.00" },
    });

    const nonce = String(previewData.confirmNonce);
    const cancelled = await callTool(app, "modify_or_cancel_reservation", {
      reservationId: "res_1",
      action: "cancel",
      confirmNonce: nonce,
    });
    expect(cancelled.isError).toBeFalsy();
    expect(parseResult(cancelled)).toMatchObject({ status: "cancelled", action: "cancel" });

    // Replaying cancel nonce is rejected.
    const replay = await callTool(app, "modify_or_cancel_reservation", {
      reservationId: "res_1",
      action: "cancel",
      confirmNonce: nonce,
    });
    expect(replay.isError).toBe(true);
    expect(parseResult(replay).code).toBe("CONFIRM_NONCE_REUSED");

    // Modify past maxPartySize is refused with audit.
    const overParty = await callTool(app, "modify_or_cancel_reservation", {
      reservationId: "res_1",
      action: "modify",
      partySize: 6,
    });
    expect(overParty.isError).toBe(true);
    expect(parseResult(overParty).code).toBe("PARTY_SIZE_EXCEEDED");
  });

  it("modify moves onto the slot held by preview_and_hold, using its holdNonce", async () => {
    const held = await callTool(app, "preview_and_hold", {
      date: "2026-12-30",
      time: "2026-12-30T20:00:00.000Z",
      partySize: 3,
    });
    const preview = await callTool(app, "modify_or_cancel_reservation", {
      reservationId: "res_1",
      action: "modify",
      holdNonce: String(parseResult(held).confirmNonce),
    });
    expect(preview.isError).toBeFalsy();
    expect(client.previewReservation).toHaveBeenCalledWith(BEARER, "res_1", {
      action: "modify",
      holdId: "hold_1",
      sessionId: "secret-session-id",
    });

    await callTool(app, "modify_or_cancel_reservation", {
      reservationId: "res_1",
      action: "modify",
      confirmNonce: String(parseResult(preview).confirmNonce),
    });
    expect(client.modifyOrCancelReservation).toHaveBeenCalledWith(
      BEARER,
      "res_1",
      expect.objectContaining({ holdId: "hold_1", sessionId: "secret-session-id" })
    );

    const forged = await callTool(app, "modify_or_cancel_reservation", {
      reservationId: "res_1",
      action: "modify",
      holdNonce: "a.b",
    });
    expect(parseResult(forged).code).toBe("CONFIRM_NONCE_INVALID");
  });

  it("join_slot_alert refuses a date already past in the venue's time zone at preview", async () => {
    // 2026-12-25T12:00Z is already the 26th in Auckland.
    const res = await callTool(app, "join_slot_alert", {
      date: "2026-12-25",
      windowStartMin: 1140,
      windowEndMin: 1260,
      partySize: 2,
    });

    expect(res.isError).toBe(true);
    expect(parseResult(res).code).toBe("PAST_DATE");
    expect(parseResult(res).confirmNonce).toBeUndefined();
    expect(venueTimeZone).toHaveBeenCalledWith("the-oak-table");
    expect(client.recordAudit).toHaveBeenCalledWith(BEARER, {
      tool: "join_slot_alert",
      statusCode: 400,
    });
  });

  it("join_slot_alert subscribes inside mandate and refuses invalid windows or oversized parties with audit", async () => {
    const overParty = await callTool(app, "join_slot_alert", {
      date: "2026-12-30",
      windowStartMin: 1140,
      windowEndMin: 1260,
      partySize: 6,
    });
    expect(overParty.isError).toBe(true);
    expect(parseResult(overParty).code).toBe("PARTY_SIZE_EXCEEDED");
    expect(client.recordAudit).toHaveBeenCalledWith(BEARER, {
      tool: "join_slot_alert",
      statusCode: 403,
    });

    const badWindow = await callTool(app, "join_slot_alert", {
      date: "2026-12-30",
      windowStartMin: 1260,
      windowEndMin: 1140,
      partySize: 2,
    });
    expect(badWindow.isError).toBe(true);
    expect(parseResult(badWindow).code).toBe("INVALID_WINDOW");

    const args = { date: "2026-12-30", windowStartMin: 1140, windowEndMin: 1260, partySize: 2 };
    const preview = await callTool(app, "join_slot_alert", args);
    expect(preview.isError).toBeFalsy();
    expect(parseResult(preview)).toMatchObject({ status: "preview", preview: args });
    expect(client.createSlotAlert).not.toHaveBeenCalled();
    expect(client.recordAudit).toHaveBeenLastCalledWith(BEARER, {
      tool: "join_slot_alert",
      statusCode: 200,
    });

    const ok = await callTool(app, "join_slot_alert", {
      ...args,
      confirmNonce: String(parseResult(preview).confirmNonce),
    });
    expect(ok.isError).toBeFalsy();
    expect(client.createSlotAlert).toHaveBeenCalledWith(BEARER, {
      ...args,
      confirmNonce: expect.any(String),
    });
    expect(parseResult(ok)).toMatchObject({
      status: "subscribed",
      alert: { id: "alert_1", status: "WAITING" },
    });

    const forged = await callTool(app, "join_slot_alert", { ...args, confirmNonce: "a.b" });
    expect(parseResult(forged).code).toBe("CONFIRM_NONCE_INVALID");
  });
});

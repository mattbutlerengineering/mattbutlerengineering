import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/index.js";
import { setVenueContext } from "../middleware/venue-context.js";
import {
  createVenueTeamService,
  LastManagerError,
  OwnerProtectedError,
  sanitizeMemberDisplayName,
} from "./venue-team.js";

vi.mock("../middleware/venue-context.js", () => ({ setVenueContext: vi.fn() }));

type Row = { userSub: string; role: "owner" | "manager" | "staff"; displayName?: string | null };

/** A fake client whose transaction runs against the same in-memory rows. */
function fakeClient(rows: Row[], hostEmergencyClose = false) {
  const state = {
    rows: rows.map((row) => ({ displayName: null, ...row })),
    hostEmergencyClose,
  };
  const venueMembership = {
    findMany: vi.fn(async () => state.rows.map((row) => ({ ...row }))),
    findUnique: vi.fn(
      async ({ where }: { where: { userSub_venueId: { userSub: string } } }) =>
        state.rows.find((row) => row.userSub === where.userSub_venueId.userSub) ?? null
    ),
    update: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { userSub_venueId: { userSub: string } };
        data: { role: Row["role"] };
      }) => {
        state.rows = state.rows.map((row) =>
          row.userSub === where.userSub_venueId.userSub ? { ...row, role: data.role } : row
        );
        return state.rows.find((row) => row.userSub === where.userSub_venueId.userSub);
      }
    ),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { userSub: string; venueId: string };
        data: { displayName: string | null };
      }) => {
        let count = 0;
        state.rows = state.rows.map((row) => {
          if (row.userSub === where.userSub) {
            count += 1;
            return { ...row, displayName: data.displayName };
          }
          return row;
        });
        return { count };
      }
    ),
  };
  const venue = {
    findUnique: vi.fn(async () => ({ hostEmergencyClose: state.hostEmergencyClose })),
    updateMany: vi.fn(async ({ data }: { data: { hostEmergencyClose: boolean } }) => {
      state.hostEmergencyClose = data.hostEmergencyClose;
      return { count: 1 };
    }),
  };
  const tx = { venueMembership, venue, $queryRaw: vi.fn(async () => []) };
  const client = {
    ...tx,
    $transaction: vi.fn(async (run: (t: typeof tx) => Promise<unknown>) => run(tx)),
  } as unknown as PrismaClient;
  return { client, state, tx };
}

const TEAM: Row[] = [
  { userSub: "auth0|owner", role: "owner", displayName: "Olive Chen" },
  { userSub: "auth0|host", role: "staff", displayName: "Sam Rivera" },
];

describe("sanitizeMemberDisplayName", () => {
  it("trims and collapses whitespace while preserving non-ASCII names", () => {
    expect(sanitizeMemberDisplayName("  José   García-López \n")).toBe("José García-López");
  });

  it("strips control characters and Unicode bidi overrides", () => {
    expect(sanitizeMemberDisplayName("\u202EOlive\u0000\tChen")).toBe("Olive Chen");
  });

  it.each([undefined, null, "", "   ", "\t\n"])("returns null for %j", (value) => {
    expect(sanitizeMemberDisplayName(value)).toBeNull();
  });

  it("never stores or returns an email address", () => {
    expect(sanitizeMemberDisplayName("ana@example.com")).toBeNull();
    expect(sanitizeMemberDisplayName("Ana <ana@example.com>")).toBeNull();
  });

  it("caps overlong names at 120 characters", () => {
    expect(sanitizeMemberDisplayName("a".repeat(200))?.length).toBe(120);
  });
});

describe("venueTeamService.get", () => {
  it("maps owner and manager to Manager, staff to Host, marks the viewer, and hides display names from Hosts", async () => {
    const { client } = fakeClient(TEAM, true);
    const team = await createVenueTeamService(client).get("venue-1", "auth0|host", false);

    expect(team).toEqual({
      members: [
        {
          userSub: "auth0|owner",
          displayName: null,
          role: "manager",
          isViewer: false,
          isOwner: true,
        },
        {
          userSub: "auth0|host",
          displayName: null,
          role: "host",
          isViewer: true,
          isOwner: false,
        },
      ],
      hostEmergencyClose: true,
      viewerRole: "host",
      viewerCanChangeOwners: false,
    });
  });

  it("shows sanitized display names to managers and platform admins, with null fallback for missing/blank/email rows", async () => {
    const { client } = fakeClient([
      { userSub: "auth0|owner", role: "owner", displayName: "Olive Chen" },
      { userSub: "auth0|mgr", role: "manager", displayName: null },
      { userSub: "auth0|blank", role: "staff", displayName: "   " },
      { userSub: "auth0|email", role: "staff", displayName: "leak@example.com" },
    ]);
    const service = createVenueTeamService(client);

    const asManager = await service.get("venue-1", "auth0|mgr", false);
    expect(asManager?.members.map((m) => [m.userSub, m.displayName])).toEqual([
      ["auth0|owner", "Olive Chen"],
      ["auth0|mgr", null],
      ["auth0|blank", null],
      ["auth0|email", null],
    ]);

    const asAdmin = await service.get("venue-1", "auth0|admin", true);
    expect(asAdmin?.members.map((m) => [m.userSub, m.displayName])).toEqual([
      ["auth0|owner", "Olive Chen"],
      ["auth0|mgr", null],
      ["auth0|blank", null],
      ["auth0|email", null],
    ]);
  });

  it("records a Host's own sign-in display name for managers without exposing names to the Host", async () => {
    const { client, state, tx } = fakeClient([
      { userSub: "auth0|owner", role: "owner", displayName: "Olive Chen" },
      { userSub: "auth0|host", role: "staff", displayName: null },
    ]);
    const service = createVenueTeamService(client);

    const hostView = await service.get("venue-1", "auth0|host", false, "  Sam Rivera  ");
    expect(tx.venueMembership.updateMany).toHaveBeenCalledWith({
      where: { userSub: "auth0|host", venueId: "venue-1" },
      data: { displayName: "Sam Rivera" },
    });
    expect(state.rows.find((r) => r.userSub === "auth0|host")?.displayName).toBe("Sam Rivera");
    expect(hostView?.members.every((m) => m.displayName === null)).toBe(true);

    const managerView = await service.get("venue-1", "auth0|owner", false);
    expect(managerView?.members.find((m) => m.userSub === "auth0|host")?.displayName).toBe(
      "Sam Rivera"
    );
  });

  it("refreshes a stale display name when the member's sign-in name changes and skips unchanged writes", async () => {
    const { client, tx } = fakeClient([
      { userSub: "auth0|owner", role: "owner", displayName: "Olive Old" },
    ]);
    const service = createVenueTeamService(client);

    const updated = await service.get("venue-1", "auth0|owner", false, "Olive Chen");
    expect(tx.venueMembership.updateMany).toHaveBeenCalledTimes(1);
    expect(updated?.members[0]?.displayName).toBe("Olive Chen");

    await service.get("venue-1", "auth0|owner", false, "Olive Chen");
    expect(tx.venueMembership.updateMany).toHaveBeenCalledTimes(1);
  });

  it("never overwrites a stored display name with blank, missing, or email claims", async () => {
    const { client, state, tx } = fakeClient([
      { userSub: "auth0|owner", role: "owner", displayName: "Olive Chen" },
    ]);
    const service = createVenueTeamService(client);

    for (const badName of [undefined, null, "", "   ", "olive@example.com"]) {
      const result = await service.get("venue-1", "auth0|owner", false, badName);
      expect(result?.members[0]?.displayName).toBe("Olive Chen");
    }
    expect(tx.venueMembership.updateMany).not.toHaveBeenCalled();
    expect(state.rows[0]?.displayName).toBe("Olive Chen");
  });

  it("never writes a membership row for a non-member platform admin", async () => {
    const { client, tx } = fakeClient(TEAM);

    await createVenueTeamService(client).get("venue-1", "auth0|admin", true, "Platform Admin");

    expect(tx.venueMembership.updateMany).not.toHaveBeenCalled();
  });

  it("treats a platform admin who is not a member as a Manager who can change owners", async () => {
    const { client } = fakeClient(TEAM);
    const team = await createVenueTeamService(client).get("venue-1", "auth0|admin", true);

    expect(team?.viewerRole).toBe("manager");
    expect(team?.viewerCanChangeOwners).toBe(true);
  });

  it("lets an owner change owners but not a manager", async () => {
    const { client } = fakeClient([...TEAM, { userSub: "auth0|mgr", role: "manager" }]);
    const service = createVenueTeamService(client);

    expect((await service.get("venue-1", "auth0|owner", false))?.viewerCanChangeOwners).toBe(true);
    expect((await service.get("venue-1", "auth0|mgr", false))?.viewerCanChangeOwners).toBe(false);
  });

  it("returns null when the venue does not exist", async () => {
    const { client } = fakeClient(TEAM);
    vi.mocked(client.venue.findUnique).mockResolvedValueOnce(null);

    expect(await createVenueTeamService(client).get("venue-x", "auth0|owner", true)).toBeNull();
  });

  it("reads the venue and its membership rows inside one venue-scoped transaction", async () => {
    const { client } = fakeClient(TEAM, true);

    await createVenueTeamService(client).get("venue-1", "auth0|host", false);

    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(setVenueContext).toHaveBeenCalledTimes(1);
  });
});

const AS_OWNER = { isAdmin: false, role: "owner" } as const;
const AS_MANAGER = { isAdmin: false, role: "manager" } as const;
const AS_ADMIN = { isAdmin: true, role: null } as const;

describe("venueTeamService.setRole", () => {
  it("promotes a Host to Manager", async () => {
    const { client, state } = fakeClient(TEAM);

    const member = await createVenueTeamService(client).setRole(
      "venue-1",
      "auth0|host",
      "manager",
      AS_MANAGER
    );

    expect(member).toEqual({ userSub: "auth0|host", role: "manager" });
    expect(state.rows[1]?.role).toBe("manager");
  });

  it("keeps an owner an owner when asked to make them a Manager", async () => {
    const { client, tx } = fakeClient(TEAM);

    await createVenueTeamService(client).setRole("venue-1", "auth0|owner", "manager", AS_OWNER);

    expect(tx.venueMembership.update).not.toHaveBeenCalled();
  });

  it("demotes a Manager to Host while another Manager remains", async () => {
    const { client, state } = fakeClient([...TEAM, { userSub: "auth0|mgr", role: "manager" }]);

    await createVenueTeamService(client).setRole("venue-1", "auth0|mgr", "host", AS_MANAGER);

    expect(state.rows[2]?.role).toBe("staff");
  });

  it("refuses a manager changing an owner's role and writes nothing", async () => {
    const { client, state, tx } = fakeClient([...TEAM, { userSub: "auth0|mgr", role: "manager" }]);

    await expect(
      createVenueTeamService(client).setRole("venue-1", "auth0|owner", "host", AS_MANAGER)
    ).rejects.toBeInstanceOf(OwnerProtectedError);
    expect(tx.venueMembership.update).not.toHaveBeenCalled();
    expect(state.rows[0]?.role).toBe("owner");
  });

  it("lets an owner demote another owner while a Manager remains", async () => {
    const { client, state } = fakeClient([...TEAM, { userSub: "auth0|owner2", role: "owner" }]);

    await createVenueTeamService(client).setRole("venue-1", "auth0|owner2", "host", AS_OWNER);

    expect(state.rows[2]?.role).toBe("staff");
  });

  it("lets a platform admin demote an owner while a Manager remains", async () => {
    const { client, state } = fakeClient([...TEAM, { userSub: "auth0|mgr", role: "manager" }]);

    await createVenueTeamService(client).setRole("venue-1", "auth0|owner", "host", AS_ADMIN);

    expect(state.rows[0]?.role).toBe("staff");
  });

  it("refuses to demote the last Manager", async () => {
    const { client, state } = fakeClient(TEAM);

    await expect(
      createVenueTeamService(client).setRole("venue-1", "auth0|owner", "host", AS_OWNER)
    ).rejects.toBeInstanceOf(LastManagerError);
    expect(state.rows[0]?.role).toBe("owner");
  });

  it("locks the venue's memberships before counting Managers", async () => {
    const { client, tx } = fakeClient(TEAM);

    await createVenueTeamService(client).setRole("venue-1", "auth0|host", "manager", AS_MANAGER);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("returns null for a user who is not a member of the venue", async () => {
    const { client } = fakeClient(TEAM);

    expect(
      await createVenueTeamService(client).setRole("venue-1", "auth0|nobody", "manager", AS_OWNER)
    ).toBeNull();
  });
});

describe("venueTeamService.setHostEmergencyClose", () => {
  it("writes the grant and reports it back", async () => {
    const { client, state } = fakeClient(TEAM);

    expect(await createVenueTeamService(client).setHostEmergencyClose("venue-1", true)).toBe(true);
    expect(state.hostEmergencyClose).toBe(true);
  });

  it("returns false when no venue row was updated", async () => {
    const { client } = fakeClient(TEAM);
    vi.mocked(client.venue.updateMany).mockResolvedValueOnce({ count: 0 } as never);

    expect(await createVenueTeamService(client).setHostEmergencyClose("venue-x", true)).toBe(false);
  });
});

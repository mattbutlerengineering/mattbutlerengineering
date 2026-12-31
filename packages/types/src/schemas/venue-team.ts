import { z } from "zod";

/**
 * The two staff roles Settings → Team shows (venue-availability, #7510).
 * `VenueMembership.role` keeps its three values: `owner` and `manager` are a
 * Manager, `staff` is a Host. No new enum value is stored.
 */
export const TEAM_ROLES = ["manager", "host"] as const;

export const TeamRoleSchema = z.enum(TEAM_ROLES);

/**
 * One venue member. Members are keyed by their Auth0 `sub`. A member's own
 * sign-in display name may be stored on their membership (#15145), visible
 * only to managers of that venue; emails are never stored or returned.
 */
export const TeamMemberSchema = z.object({
  userSub: z.string(),
  /**
   * Member's sign-in display name, visible only to managers of this venue.
   * `null` for Hosts, before the member has signed in with a usable name, or
   * when their sign-in carried only an email address.
   */
  displayName: z.string().nullable(),
  role: TeamRoleSchema,
  /** True for the caller's own membership row. */
  isViewer: z.boolean(),
  /**
   * True for a stored `owner` (shown as a Manager). Only an owner or a
   * platform admin may change an owner's role, so the owner marker is never
   * lost to a manager's demotion.
   */
  isOwner: z.boolean(),
});

/** `GET /api/v1/venues/:id/team`. */
export const VenueTeamSchema = z.object({
  members: z.array(TeamMemberSchema),
  /** "Hosts can close in an emergency" (`Venue.hostEmergencyClose`). */
  hostEmergencyClose: z.boolean(),
  /** The caller's role at this venue; platform admins count as a Manager. */
  viewerRole: TeamRoleSchema,
  /** True when the caller is an owner or a platform admin, the only callers who may change an owner's role. */
  viewerCanChangeOwners: z.boolean(),
});

/** `PATCH /api/v1/venues/:id/team/members/:userSub`. */
export const UpdateTeamMemberRoleRequestSchema = z.object({ role: TeamRoleSchema });

/** The stored member after `PATCH /api/v1/venues/:id/team/members/:userSub`. */
export const UpdatedTeamMemberSchema = z.object({ userSub: z.string(), role: TeamRoleSchema });

/** `PATCH /api/v1/venues/:id/team`: the Host emergency-close grant. */
export const UpdateVenueTeamRequestSchema = z.object({ hostEmergencyClose: z.boolean() });

export type TeamRole = z.infer<typeof TeamRoleSchema>;
export type TeamMember = z.infer<typeof TeamMemberSchema>;
export type VenueTeam = z.infer<typeof VenueTeamSchema>;
export type UpdateTeamMemberRoleRequest = z.infer<typeof UpdateTeamMemberRoleRequestSchema>;
export type UpdateVenueTeamRequest = z.infer<typeof UpdateVenueTeamRequestSchema>;

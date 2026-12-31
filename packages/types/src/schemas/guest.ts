import { z } from "zod";

export const StaffNoteSchema = z.object({
  text: z.string(),
  createdBy: z.string(),
  createdAt: z.string(),
});

export const CommunicationPreferenceSchema = z.enum([
  "email_only",
  "sms_only",
  "both",
  "transactional_only",
]);

export const GuestSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  name: z.string(),
  notes: z.string().nullable(),
  visitCount: z.number(),
  noShowCount: z.number(),
  lastNoShowAt: z.string().nullable().optional(),
  riskScore: z.enum(["trusted", "standard", "risky"]),
  lifetimeSpend: z.string().nullable(),
  lastVisit: z.string().nullable(),
  tags: z.array(z.string()).nullable(),
  dietaryRestrictions: z.array(z.string()).nullable(),
  communicationPreference: CommunicationPreferenceSchema,
  staffNotes: z.array(StaffNoteSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const GuestSegmentSchema = z.object({
  name: z.string(),
  description: z.string(),
  count: z.number(),
});

export const SiblingGroupRecognitionSchema = z.object({
  regularsClub: z.boolean(),
  dietaryRestrictions: z.array(z.string()),
});

export const GuestRecognitionSchema = z.object({
  recognized: z.boolean(),
  firstName: z.string().nullable(),
  visitCount: z.number(),
  hasPreferences: z.boolean(),
  siblingRecognition: SiblingGroupRecognitionSchema.nullable().optional(),
});

/** Opt-in consent status for cross-venue group recognition on the guest manage page (#13703). */
export const GroupGuestConsentStatusSchema = z.object({
  available: z.boolean(),
  groupName: z.string().nullable(),
  consented: z.boolean(),
  consentedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type GroupGuestConsentStatus = z.infer<typeof GroupGuestConsentStatusSchema>;

/** One row of GET /api/v1/guests/lapsing (guestService.scanLapsedGuests). */
export const LapsingGuestSchema = z.object({
  guestId: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  communicationPreference: CommunicationPreferenceSchema,
  /** The server's consent answer for a win-back: false once unsubscribed or `transactional_only`. */
  canReceiveWinBack: z.boolean(),
  avgFrequencyDays: z.number(),
  daysSinceLastVisit: z.number(),
  daysOverdue: z.number(),
  /** ISO time the email provider last accepted a win-back for this guest; `null` = none confirmed. Set by the route, absent on the SSE push. */
  lastWinBackAt: z.string().nullable().optional(),
  /** ISO time of a send attempt that was never confirmed (it may or may not have gone out); `null` = none outstanding. */
  winBackAttemptedAt: z.string().nullable().optional(),
});

/** POST /api/v1/guests/:id/win-back result. */
export const WinBackResultSchema = z.object({ sent: z.boolean() });

/** One Regulars Club member of a venue (GET /api/v1/guests/members). */
export const GuestMemberSchema = z.object({
  id: z.string(),
  guestId: z.string(),
  guestName: z.string(),
  guestEmail: z.string().nullable(),
  tier: z.enum(["REGULAR"]),
  status: z.enum(["ACTIVE", "REVOKED"]),
  invitedAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type GuestMember = z.infer<typeof GuestMemberSchema>;

/** POST /api/v1/guests/members body. */
export const InviteMemberBodySchema = z.object({
  venueId: z.string().describe("Venue ID"),
  email: z.email().describe("Email the member link is sent to"),
  name: z.string().min(1).describe("Guest name, used only when no guest has this email yet"),
});

/** POST /api/v1/guests/:id/revoke-membership result. */
export const RevokeMemberResultSchema = z.object({ revoked: z.boolean() });

/**
 * GET /public/v1/venues/:slug/member: whether the request's member link is valid at the venue,
 * and how many days early it books. A missing, invalid, expired, revoked or other-venue link is
 * all `{ member: false, leadDays: 0 }`, so the reply never says why (#9627).
 */
export const PublicMemberStatusSchema = z.object({
  member: z.boolean(),
  leadDays: z.number().int().min(0),
});
export type PublicMemberStatus = z.infer<typeof PublicMemberStatusSchema>;

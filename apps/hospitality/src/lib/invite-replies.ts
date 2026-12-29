import { z } from "zod";
import type { InviteData, InviteRsvp } from "@mbe/api-client";
import { searchText } from "../utils/search-text.js";

/**
 * The replies this device gave on a party invitation, by name, so the same name changes its
 * answer instead of adding a second one (#14679). One phone may answer for several people.
 * Kept under the link, which survives a move to another time, and under the booking, which can be
 * shared through several links. The server ignores a reply id from any other booking.
 */
const savedReplySchema = z.object({
  replyId: z.string(),
  firstName: z.string(),
  status: z.enum(["IN", "OUT"]),
});
const savedRepliesSchema = z.record(z.string(), savedReplySchema);

export type SavedReply = z.infer<typeof savedReplySchema>;

export type OpenInvite = Pick<InviteData, "venue" | "date" | "time"> & { token: string };

const storageKeys = ({ token, venue, date, time }: OpenInvite): readonly string[] => [
  `mbe-invite-replies:${token}`,
  `mbe-invite-replies:${venue.slug}:${date}:${time}`,
];
const nameKey = (firstName: string) => searchText(firstName.trim());

function readAll(key: string): Record<string, SavedReply> {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = savedRepliesSchema.safeParse(raw ? JSON.parse(raw) : {});
    return parsed.success ? parsed.data : {};
  } catch {
    // Storage blocked or the value is junk: every reply counts as a new one.
    return {};
  }
}

export function savedReplyFor(invite: OpenInvite, firstName: string): SavedReply | undefined {
  const name = nameKey(firstName);
  return storageKeys(invite)
    .map((key) => new Map(Object.entries(readAll(key))).get(name))
    .find((reply) => reply !== undefined);
}

/** Best effort: false when storage is blocked, where a changed answer adds a reply, as before. */
export function saveReply(invite: OpenInvite, reply: InviteRsvp, replyId: string): boolean {
  const saved: SavedReply = { replyId, firstName: reply.firstName, status: reply.status };
  try {
    for (const key of storageKeys(invite)) {
      window.localStorage.setItem(
        key,
        JSON.stringify({ ...readAll(key), [nameKey(reply.firstName)]: saved })
      );
    }
    return true;
  } catch {
    return false;
  }
}

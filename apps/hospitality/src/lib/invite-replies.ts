import { z } from "zod";
import type { InviteRsvp } from "@mbe/api-client";
import { searchText } from "../utils/search-text.js";

/**
 * The replies this device gave on a party invitation, by name, so the same name changes its
 * answer instead of adding a second one (#14679). One phone may answer for several people.
 */
const savedReplySchema = z.object({
  replyId: z.string(),
  firstName: z.string(),
  status: z.enum(["IN", "OUT"]),
});
const savedRepliesSchema = z.record(z.string(), savedReplySchema);

export type SavedReply = z.infer<typeof savedReplySchema>;

const storageKey = (token: string) => `mbe-invite-replies:${token}`;
const nameKey = (firstName: string) => searchText(firstName.trim());

function readAll(token: string): Record<string, SavedReply> {
  try {
    const raw = window.localStorage.getItem(storageKey(token));
    const parsed = savedRepliesSchema.safeParse(raw ? JSON.parse(raw) : {});
    return parsed.success ? parsed.data : {};
  } catch {
    // Storage blocked or the value is junk: every reply counts as a new one.
    return {};
  }
}

export function savedReplyFor(token: string, firstName: string): SavedReply | undefined {
  return new Map(Object.entries(readAll(token))).get(nameKey(firstName));
}

/** Best effort: false when storage is blocked, where a changed answer adds a reply, as before. */
export function saveReply(token: string, reply: InviteRsvp, replyId: string): boolean {
  const saved: SavedReply = { replyId, firstName: reply.firstName, status: reply.status };
  try {
    window.localStorage.setItem(
      storageKey(token),
      JSON.stringify({ ...readAll(token), [nameKey(reply.firstName)]: saved })
    );
    return true;
  } catch {
    return false;
  }
}

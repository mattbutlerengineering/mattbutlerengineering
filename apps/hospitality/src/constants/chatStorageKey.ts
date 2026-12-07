import { useAuth } from "@mbe/auth/react";
import { useVenue } from "../contexts/VenueContext.js";

/**
 * Where the staff chat keeps its conversation for the life of the tab. One
 * conversation per signed-in user and venue: the drawer and the /chat page use
 * the same key, so they show the same conversation.
 */

const PREFIX = "mbe-hospitality-chat:";

export function chatStorageKey(
  userId: string | undefined,
  venueId: string | undefined
): string | undefined {
  return userId && venueId ? `${PREFIX}${userId}:${venueId}` : undefined;
}

export function useChatStorageKey(): string | undefined {
  const { user } = useAuth();
  const { selectedVenue } = useVenue();
  return chatStorageKey(user?.id, selectedVenue?.id);
}

function storedChatKeys(): string[] {
  try {
    return Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i)).filter(
      (key): key is string => key !== null && key.startsWith(PREFIX)
    );
  } catch {
    // Blocked storage never held a conversation.
    return [];
  }
}

/** Conversations hold guest details: sign-out must not leave them in the tab. */
export function clearChatConversations(): void {
  storedChatKeys().forEach((key) => sessionStorage.removeItem(key));
}

import { useAuth } from "@mbe/auth/react";
import { chatStorageKey } from "../constants/chatStorageKey.js";
import { useVenue } from "../contexts/VenueContext.js";

/** The kept conversation of the signed-in user at the selected venue. */
export function useChatStorageKey(): string | undefined {
  const { user } = useAuth();
  const { selectedVenue } = useVenue();
  return chatStorageKey(user?.id, selectedVenue?.id);
}

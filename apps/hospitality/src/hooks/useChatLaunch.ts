import { useEffect } from "react";
import type { PreServiceNudge } from "@mbe/types";

export interface ChatLaunchRequest {
  readonly id: string;
  readonly prompt: string;
  readonly contextLabel: string;
  readonly nudge?: {
    readonly signal: PreServiceNudge["signal"];
    readonly count: number;
    readonly serviceKey: string;
  };
}

let sequence = 0;
let listener: ((request: ChatLaunchRequest) => void) | null = null;

/** Opens the hospitality chat panel pre-seeded with a contextual draft and chip label. */
export function launchChat(request: Omit<ChatLaunchRequest, "id">): void {
  sequence += 1;
  listener?.({ ...request, id: `launch-${sequence}` });
}

/** Subscribes DashboardLayout to one-shot contextual chat launch requests. */
export function useChatLaunchListener(onLaunch: (request: ChatLaunchRequest) => void): void {
  useEffect(() => {
    listener = onLaunch;
    return () => {
      if (listener === onLaunch) listener = null;
    };
  }, [onLaunch]);
}

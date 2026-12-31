import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { DenialDescription, PermissionDenial } from "@mattbutlerengineering/rialto";
import { availabilityPath } from "../components/availability/availability-address.js";
import { settingsPath } from "../components/settings/settings-sections.js";
import { chatActionDestination } from "./chatActionDestination.js";
import type { ChatNavigationInput } from "./chatNavigationPath.js";

const AVAILABILITY_HUB = availabilityPath({ view: "hub" });

const ROUTE_TARGET_LABELS: Readonly<Record<string, ChatNavigationInput & { labelKey: string }>> = {
  "/timeline": { page: "timeline", labelKey: "chat.denial.openTimeline" },
  "/guests": { page: "guests", labelKey: "chat.denial.openGuests" },
  "/guests?tab=recovery": {
    page: "guests",
    focus: { kind: "tab", id: "recovery" },
    labelKey: "chat.denial.openRecovery",
  },
  "/waitlist": { page: "waitlist", labelKey: "chat.denial.openWaitlist" },
  "/menus": { page: "menus", labelKey: "chat.denial.openMenus" },
  [settingsPath("venue")]: {
    page: "settings",
    focus: { kind: "tab", id: "venue" },
    labelKey: "chat.denial.openSettings",
  },
  [AVAILABILITY_HUB]: { page: "availability", labelKey: "chat.denial.openAvailability" },
};

function matchRoute(path: string | null): string | null {
  if (!path) return null;
  if (Object.hasOwn(ROUTE_TARGET_LABELS, path)) return path;
  const base = path.split("?")[0] ?? "";
  if (Object.hasOwn(ROUTE_TARGET_LABELS, base)) return base;
  if (base.startsWith(`${AVAILABILITY_HUB}/`)) return AVAILABILITY_HUB;
  return null;
}

/**
 * Pure mapper turning a `permission_denied` event into an inline recovery action
 * (direct route link to the manual screen plus 1-tap manager handoff) (#13632).
 */
export function describeChatDenial(
  denial: PermissionDenial,
  t: (key: string) => string
): DenialDescription {
  const destination = chatActionDestination(denial.toolName, {});
  const matched = matchRoute(destination);
  const entry = matched ? ROUTE_TARGET_LABELS[matched] : undefined;
  if (!entry) {
    return { allowHandoff: true };
  }
  const { labelKey, ...target } = entry;
  return {
    primaryAction: { label: t(labelKey), target },
    allowHandoff: true,
  };
}

export function useDescribeChatDenial(): (denial: PermissionDenial) => DenialDescription {
  const { t } = useTranslation();
  return useCallback(
    (denial: PermissionDenial) => describeChatDenial(denial, t as (key: string) => string),
    [t]
  );
}

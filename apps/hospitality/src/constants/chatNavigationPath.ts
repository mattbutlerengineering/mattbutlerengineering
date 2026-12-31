import { availabilityPath } from "../components/availability/availability-address.js";
import { SETTINGS_SECTIONS, settingsPath } from "../components/settings/settings-sections.js";
import { openFormOffer } from "../components/form-chat/form-offer.js";
import { CHAT_PAGES } from "./chatPageContext.js";

/**
 * Where a navigation button the agent offered (#12619) goes. The agent names a page, a record and
 * a day; this builds the router path, the same way `chatActionDestination` does for a confirmed
 * write. `null` means the page is not one the app knows, so the button does nothing.
 */

const RECORD_ID = /^[\w-]{1,64}$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Pages whose `?date=` names the day on screen (mirrors chatPageContext). */
const DATED_PAGES = new Set(["timeline", "reservations", "briefing", "night"]);

export interface ChatNavigationInput {
  readonly page: string;
  readonly focus?: { readonly kind: string; readonly id: string };
  readonly focusDate?: string;
  /** A form to open prefilled (#12620); the user saves in the form. */
  readonly form?: { readonly id: string; readonly data: Readonly<Record<string, string>> };
}

function withParams(path: string, params: Readonly<Record<string, string | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, value);
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export function chatNavigationPath(target: ChatNavigationInput): string | null {
  const { page, focus, focusDate } = target;
  if (!CHAT_PAGES.has(page)) return null;
  const date =
    DATED_PAGES.has(page) && focusDate && CALENDAR_DATE.test(focusDate) ? focusDate : undefined;
  const id = focus && RECORD_ID.test(focus.id) ? focus.id : undefined;
  switch (page) {
    case "timeline":
      return withParams("/timeline", {
        date,
        selected: focus?.kind === "reservation" ? id : undefined,
      });
    case "menus":
      return focus?.kind === "menu" && id ? `/menus/${id}` : "/menus";
    case "availability":
      return availabilityPath({ view: "hub" });
    case "floor-plans":
      return availabilityPath({
        view: "floorPlans",
        floorPlanId: focus?.kind === "floorPlan" ? id : undefined,
      });
    case "guests":
      return withParams("/guests", {
        tab: focus?.kind === "tab" && id === "recovery" ? id : undefined,
      });
    case "settings":
      return settingsPath(
        SETTINGS_SECTIONS.find((s) => focus?.kind === "tab" && s === id) ?? "you"
      );
    default:
      return withParams(`/${page}`, { date });
  }
}

/** A tap on the agent's button: the offered form, prefilled, else the page. Unknown pages do nothing. */
export function openChatNavigation(
  target: ChatNavigationInput,
  navigate: (path: string) => void
): void {
  if (
    target.form &&
    openFormOffer({ ...target.form, focus: target.focus, focusDate: target.focusDate }, navigate)
  ) {
    return;
  }
  const path = chatNavigationPath(target);
  if (path) navigate(path);
}

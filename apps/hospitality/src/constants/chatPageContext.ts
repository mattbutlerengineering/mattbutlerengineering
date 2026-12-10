/**
 * What the chat knows about the page it is opened on (#7924): the dashboard page,
 * the record that page has open, and the day it shows, all read from the URL.
 * The agent validates each value again and drops any it doesn't accept.
 */

/**
 * Dashboard pages the agent describes. Checked against the agent service's own
 * `CHAT_PAGES` (services/agent/src/routes/gen-agent-pages.ts) by
 * chatPageContext.pages-sync.test.ts — keep this list in step with that one.
 */
export const CHAT_PAGES = new Set([
  "timeline",
  "dashboard",
  "reservations",
  "guests",
  "waitlist",
  "briefing",
  "night",
  "floor-plans",
  "availability",
  "menus",
  "booking-widget",
  "settings",
]);

/** Pages whose `?date=` names the day on screen. */
const DATED_PAGES = new Set(["timeline", "reservations", "briefing", "night"]);

const RECORD_ID = /^[\w-]{1,64}$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ChatFocus {
  readonly kind: "reservation" | "floorPlan" | "menu";
  readonly id: string;
}

export interface ChatPageContext {
  readonly page?: string;
  readonly focus?: ChatFocus;
  readonly focusDate?: string;
}

function focusFor(page: string, rest: readonly string[], params: URLSearchParams) {
  const pathId = rest[0];
  const raw =
    page === "timeline"
      ? { kind: "reservation" as const, id: params.get("selected") }
      : page === "floor-plans"
        ? { kind: "floorPlan" as const, id: pathId }
        : page === "menus"
          ? { kind: "menu" as const, id: pathId }
          : undefined;
  return raw?.id && RECORD_ID.test(raw.id) ? { kind: raw.kind, id: raw.id } : undefined;
}

/** The chat context for `pathname` + `search`; empty for a page the agent doesn't know. */
export function chatPageContext(pathname: string, search: string): ChatPageContext {
  const segments = pathname
    .replace(/^\/hospitality/, "")
    .split("/")
    .filter(Boolean);
  // Floor plans live under Availability (#9944 S3); the agent still knows them as `floor-plans`.
  const underAvailability = segments[0] === "availability" && segments[1] === "floor-plans";
  const [page = "timeline", ...rest] = underAvailability ? segments.slice(1) : segments;
  if (!CHAT_PAGES.has(page)) return {};
  const params = new URLSearchParams(search);
  const focus = focusFor(page, rest, params);
  const date = params.get("date");
  const focusDate = DATED_PAGES.has(page) && date && CALENDAR_DATE.test(date) ? date : undefined;
  return { page, ...(focus ? { focus } : {}), ...(focusDate ? { focusDate } : {}) };
}

const GENERAL_SUGGESTIONS = [
  "chat.suggestions.tonight",
  "chat.suggestions.openTables",
  "chat.suggestions.availability",
  "chat.suggestions.walkIn",
] as const;

const PAGE_SUGGESTIONS = {
  availability: [
    "chat.suggestions.tonightChanges",
    "chat.suggestions.stopOnline",
    "chat.suggestions.availability",
    "chat.suggestions.tonight",
  ],
} as const;

export type ChatSuggestionKey =
  | (typeof GENERAL_SUGGESTIONS)[number]
  | (typeof PAGE_SUGGESTIONS)[keyof typeof PAGE_SUGGESTIONS][number];

/** Starter prompts for an empty chat on `page`: the questions the chat answers well there. */
export function chatSuggestionKeys(page: string | undefined): readonly ChatSuggestionKey[] {
  return page && Object.hasOwn(PAGE_SUGGESTIONS, page)
    ? PAGE_SUGGESTIONS[page as keyof typeof PAGE_SUGGESTIONS]
    : GENERAL_SUGGESTIONS;
}

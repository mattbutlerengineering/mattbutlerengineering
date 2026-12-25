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
  "host",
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
  readonly kind: "reservation" | "floorPlan" | "menu" | "table" | "waitlistEntry";
  readonly id: string;
  /** UI-only human-readable label for ContextChip; never sent on the wire. */
  readonly label?: string;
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
  host: [
    "chat.suggestions.openTables",
    "chat.suggestions.waitlistNext",
    "chat.suggestions.walkIn",
    "chat.suggestions.hostMoves",
  ],
  timeline: [
    "chat.suggestions.tonight",
    "chat.suggestions.openTables",
    "chat.suggestions.timelineGaps",
    "chat.suggestions.walkIn",
  ],
  reservations: [
    "chat.suggestions.availability",
    "chat.suggestions.reservationsUpcoming",
    "chat.suggestions.reservationsDeposits",
    "chat.suggestions.tonight",
  ],
  guests: [
    "chat.suggestions.guestsVips",
    "chat.suggestions.guestsLapsing",
    "chat.suggestions.guestsNotes",
    "chat.suggestions.tonight",
  ],
  menus: [
    "chat.suggestions.menusSoldOut",
    "chat.suggestions.menusMarkSoldOut",
    "chat.suggestions.menusList",
    "chat.suggestions.menusUpdatePrice",
  ],
  "floor-plans": [
    "chat.suggestions.floorPlansActive",
    "chat.suggestions.floorPlansCapacity",
    "chat.suggestions.openTables",
    "chat.suggestions.tonight",
  ],
  briefing: [
    "chat.suggestions.briefingOverview",
    "chat.suggestions.guestsVips",
    "chat.suggestions.menusSoldOut",
    "chat.suggestions.tonightChanges",
  ],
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

const WELCOME_FALLBACK = {
  title: "chat.welcome.title",
  description: "chat.welcome.description",
} as const;

const PAGE_WELCOME_KEYS = {
  host: {
    title: "chat.welcomePages.host.title",
    description: "chat.welcomePages.host.description",
  },
  timeline: {
    title: "chat.welcomePages.timeline.title",
    description: "chat.welcomePages.timeline.description",
  },
  dashboard: {
    title: "chat.welcomePages.dashboard.title",
    description: "chat.welcomePages.dashboard.description",
  },
  reservations: {
    title: "chat.welcomePages.reservations.title",
    description: "chat.welcomePages.reservations.description",
  },
  guests: {
    title: "chat.welcomePages.guests.title",
    description: "chat.welcomePages.guests.description",
  },
  waitlist: {
    title: "chat.welcomePages.waitlist.title",
    description: "chat.welcomePages.waitlist.description",
  },
  briefing: {
    title: "chat.welcomePages.briefing.title",
    description: "chat.welcomePages.briefing.description",
  },
  night: {
    title: "chat.welcomePages.night.title",
    description: "chat.welcomePages.night.description",
  },
  "floor-plans": {
    title: "chat.welcomePages.floorPlans.title",
    description: "chat.welcomePages.floorPlans.description",
  },
  availability: {
    title: "chat.welcomePages.availability.title",
    description: "chat.welcomePages.availability.description",
  },
  menus: {
    title: "chat.welcomePages.menus.title",
    description: "chat.welcomePages.menus.description",
  },
  "booking-widget": {
    title: "chat.welcomePages.bookingWidget.title",
    description: "chat.welcomePages.bookingWidget.description",
  },
  settings: {
    title: "chat.welcomePages.settings.title",
    description: "chat.welcomePages.settings.description",
  },
} as const;

export type ChatWelcomeKeys =
  typeof WELCOME_FALLBACK | (typeof PAGE_WELCOME_KEYS)[keyof typeof PAGE_WELCOME_KEYS];

/** Contextual welcome title/description keys for `page`, falling back when page context is absent. */
export function chatWelcomeKeys(page: string | undefined): ChatWelcomeKeys {
  return page && Object.hasOwn(PAGE_WELCOME_KEYS, page)
    ? PAGE_WELCOME_KEYS[page as keyof typeof PAGE_WELCOME_KEYS]
    : WELCOME_FALLBACK;
}

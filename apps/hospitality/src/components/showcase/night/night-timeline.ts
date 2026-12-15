/**
 * The nine-scene paper-cut night: the scene table. Scroll position, not a
 * clock, decides which one plays (see NightShowcase).
 */

export interface NightScene {
  /** Anchor id, matching the scene ids in service-night.ts. */
  id: string;
  hour: string;
  label: string;
  headline: string;
  sub: string;
}

export const NIGHT_SCENES: readonly NightScene[] = [
  {
    id: "hero",
    hour: "15:00",
    label: "Before service",
    headline: "Tonight, handled.",
    sub: "Follow one night of service, from the afternoon briefing to the last table.",
  },
  {
    id: "prep",
    hour: "15:30",
    label: "Prep",
    headline: "Walk in already knowing the room.",
    sub: "The briefing is waiting before the first cover arrives.",
  },
  {
    id: "doors",
    hour: "17:00",
    label: "Doors",
    headline: "The sign comes on. The book is already filling.",
    sub: "Guests reserve from your own booking page while you set the room.",
  },
  {
    id: "rush",
    hour: "19:30",
    label: "The rush",
    headline: "See the whole room on one screen.",
    sub: "Every table against the clock, updated on every host screen as it happens.",
  },
  {
    id: "assistant",
    hour: "20:10",
    label: "The assistant",
    headline: "Say what you need. It does the rest.",
    sub: "The rain starts and the terrace has to close. Tell the assistant in your own words.",
  },
  {
    id: "guest",
    hour: "21:00",
    label: "The guest",
    headline: "Guests keep you posted without a phone call.",
    sub: "One link lets a guest change the booking, bring their party in, or say they are running late.",
  },
  {
    id: "close",
    hour: "23:30",
    label: "Close",
    headline: "The last table leaves. The night adds up.",
    sub: "Covers, table turns and no-shows, counted the moment service ends.",
  },
  {
    id: "roadmap",
    hour: "00:00",
    label: "After hours",
    headline: "What we would build next.",
    sub: "Ideas, not features. Each one designed and waiting for the venue that wants it first.",
  },
  {
    id: "morning",
    hour: "07:00",
    label: "Morning",
    headline: "Tomorrow is already set.",
    sub: "Tell Matt how your venue runs, and see a night like this with your tables and your guests.",
  },
];

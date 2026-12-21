/** The dashboard pages the chat can be opened on, and what each one shows staff. */
export const CHAT_PAGES = {
  host: "Host stand page (live floor plan, waitlist and incoming arrivals)",
  timeline: "Timeline page (the day's bookings on the floor, table by table)",
  dashboard: "Dashboard page (today's covers, waitlist and lapsing guests)",
  reservations: "Reservations page (the booking list)",
  guests: "Guests page (the guest directory)",
  waitlist: "Waitlist page (walk-ins waiting for a table)",
  briefing: "Briefing page (the pre-shift briefing)",
  night: "Night in numbers page (covers, table turns and no-shows for one service night)",
  "floor-plans": "Floor plans page (the venue's layouts and tables)",
  availability: "Availability page (schedules, closures and Tonight changes)",
  menus: "Menus page (the venue's menus and items)",
  "booking-widget": "Booking widget page (the guest booking widget preview)",
  settings: "Settings page (preferences, venue profile and team)",
} as const;
export type ChatPage = keyof typeof CHAT_PAGES;
export const CHAT_PAGE_NAMES = Object.keys(CHAT_PAGES) as [ChatPage, ...ChatPage[]];

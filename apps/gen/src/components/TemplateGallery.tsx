import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Badge, Button, EmptyState, Shortcut } from "@mattbutlerengineering/rialto";
import styles from "./TemplateGallery.module.css";
import { shortcutKeys } from "../lib/shortcuts.js";

// ---------------------------------------------------------------------------
// Template data types
// ---------------------------------------------------------------------------

interface Template {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: TemplateCategory;
  readonly prompt: string;
}

type TemplateCategory = "Dashboards" | "Forms" | "Data Display" | "Marketing" | "Feedback";

const ALL_CATEGORIES: readonly TemplateCategory[] = [
  "Dashboards",
  "Forms",
  "Data Display",
  "Marketing",
  "Feedback",
] as const;

// ---------------------------------------------------------------------------
// Template catalog
// ---------------------------------------------------------------------------

export const TEMPLATES: readonly Template[] = [
  // Dashboards
  {
    id: "analytics-dashboard",
    title: "Analytics Dashboard",
    description: "KPI cards, a large headline stat, and a recent activity table",
    category: "Dashboards",
    prompt:
      "Dashboard with KPI cards in Cards, a Stat for the headline figure, a BarChart of monthly revenue for the last 6 months, Badges showing week-over-week change, and a recent activity DataTable",
  },
  {
    id: "admin-dashboard",
    title: "Admin Dashboard",
    description: "User stats, system health indicators, and quick actions",
    category: "Dashboards",
    prompt: "Admin panel with user stats, system health indicators, and quick actions",
  },
  {
    id: "sales-dashboard",
    title: "Sales Dashboard",
    description: "Revenue headline, top products table, and a conversion funnel breakdown",
    category: "Dashboards",
    prompt:
      "Sales overview with a Stat revenue headline, a top products Table, and a conversion funnel laid out as a DataList of stages with their counts and percentages",
  },

  // Forms
  {
    id: "registration-form",
    title: "Registration Form",
    description: "Multi-step registration with personal info, preferences, and confirmation",
    category: "Forms",
    prompt: "Multi-step registration with personal info, preferences, and confirmation",
  },
  {
    id: "checkout-form",
    title: "Checkout Form",
    description: "E-commerce checkout with shipping, payment, and order summary",
    category: "Forms",
    prompt: "E-commerce checkout with shipping, payment, and order summary",
  },
  {
    id: "survey-form",
    title: "Survey Form",
    description:
      "Post-visit guest survey with rating sliders, an occasion select, a comments box, and a progress bar",
    category: "Forms",
    prompt:
      "Post-visit guest feedback survey with sliders for rating the food, service, and atmosphere from 1 to 5, a select for the occasion they were celebrating, checkboxes for what they would come back for, a text area for anything else they want to tell the kitchen, and a progress bar showing how far through the survey they are",
  },

  // Data Display
  {
    id: "data-table",
    title: "Data Table",
    description: "Sortable, filterable data table with pagination, search, and bulk actions",
    category: "Data Display",
    prompt: "Sortable, filterable data table with pagination, search, and bulk actions",
  },
  {
    id: "host-stand-sections",
    title: "Host Stand Sections",
    description: "An always-visible list of dining sections or shifts for the host to pick from",
    category: "Data Display",
    prompt:
      "Host stand screen with an always-visible Listbox of dining sections or shifts to pick from, a Badge on each showing open tables, and a Stat for the selected section's covers so far tonight",
  },
  {
    id: "kanban-board",
    title: "Kanban Board",
    description: "Project management board with draggable columns and task cards",
    category: "Data Display",
    prompt: "Project management board with draggable columns and task cards",
  },
  {
    id: "timeline",
    title: "Timeline",
    description: "Activity timeline with icons, timestamps, and expandable details",
    category: "Data Display",
    prompt: "Activity timeline with icons, timestamps, and expandable details",
  },

  // Marketing
  {
    id: "landing-page",
    title: "Landing Page",
    description: "SaaS landing page with hero, features grid, testimonials, and CTA",
    category: "Marketing",
    prompt: "SaaS landing page with hero, features grid, testimonials, and CTA",
  },
  {
    id: "pricing-page",
    title: "Pricing Page",
    description: "Pricing comparison table with three tiers and feature checklist",
    category: "Marketing",
    prompt: "Pricing comparison table with three tiers and feature checklist",
  },
  {
    id: "blog-layout",
    title: "Blog Layout",
    description: "Blog post layout with featured image, content, author bio, and related posts",
    category: "Marketing",
    prompt: "Blog post layout with featured image, content, author bio, and related posts",
  },
  {
    id: "help-center-page",
    title: "Help Center Page",
    description: "Documentation article with a page header, body content, and inline help tooltips",
    category: "Marketing",
    prompt:
      "Help center article page with a header showing the article title and category, body content with section headings, and small help Tooltips next to technical terms explaining what they mean",
  },

  // Data Display (continued)
  {
    id: "team-directory",
    title: "Team Directory",
    description: "Searchable staff directory listing members with avatars, roles, and contact info",
    category: "Data Display",
    prompt:
      "Searchable team directory listing each person with an avatar, name, role, and contact details in a clean scannable list",
  },
  {
    id: "keyboard-shortcuts",
    title: "Keyboard Shortcuts Reference",
    description:
      "Reference page listing shortcuts grouped by category with styled key combinations",
    category: "Data Display",
    prompt:
      "Keyboard shortcuts reference page listing shortcuts grouped by category, each shown as a description next to its key combination styled like a physical keyboard key",
  },

  // Forms (continued)
  {
    id: "preferences-panel",
    title: "Preferences Panel",
    description: "Settings screen with toggle switches and a segmented theme switcher",
    category: "Forms",
    prompt:
      "User preferences screen with a list of toggles for feature settings and a segmented control to switch between light, dark, and system theme",
  },

  // Feedback
  {
    id: "notification-center",
    title: "Notification Center",
    description: "Feed of alert messages alongside a dismissible site-wide announcement banner",
    category: "Feedback",
    prompt:
      "Notification center showing a feed of alert messages grouped by severity, alongside a dismissible announcement banner at the top for a site-wide notice",
  },
  {
    id: "loading-empty-states",
    title: "Loading & Empty States",
    description:
      "Content placeholders that transition into a friendly empty state when there's nothing to show",
    category: "Feedback",
    prompt:
      "Content area showing Skeleton loading placeholders while data loads, then a friendly EmptyState with an icon and message when no results are found, all wrapped in an ErrorBoundary so a failed load shows a recovery message instead of a blank page",
  },

  // Feedback (continued)
  {
    id: "settings-modal-flow",
    title: "Settings Modal Flow",
    description:
      "Confirmation dialog for destructive actions and a slide-out drawer for advanced options",
    category: "Feedback",
    prompt:
      "Settings flow with a confirmation Dialog that appears before a destructive action, and a slide-out Drawer with Toggles and Inputs for advanced configuration options",
  },
  {
    id: "capacity-monitor",
    title: "Capacity Monitor",
    description: "Covers booked against each room's limit as meters with warning badges",
    category: "Feedback",
    prompt:
      "Tonight's capacity monitor for a restaurant, showing covers booked against the limit for the dining room, the bar, and the patio as meters, each with a badge that turns to a warning once that room is nearly full",
  },

  // Data Display (continued)
  {
    id: "tabbed-settings-panel",
    title: "Tabbed Settings Panel",
    description: "Account settings organized into tabs for profile, notifications, and security",
    category: "Data Display",
    prompt:
      "Settings panel organized into tabs for profile, notifications, and security, each tab showing its own group of fields",
  },

  // Marketing (continued)
  {
    id: "app-shell",
    title: "App Shell",
    description: "Full site shell with a top navigation header and an FAQ accordion",
    category: "Marketing",
    prompt:
      "Marketing site app shell with an AppBar and NavigationMenu for primary site navigation across the top of the page, a hero section below it, and an FAQ section built from an Accordion where each question expands to reveal its answer, with a Navbar pinned to the bottom of the screen on phones",
  },
  {
    id: "docs-wiki-page",
    title: "Docs / Wiki Page",
    description: "Documentation page with a breadcrumb trail, page header, and site footer",
    category: "Marketing",
    prompt:
      "Documentation wiki page with a breadcrumb trail showing the page's location in the docs hierarchy, a page header with the article title, body content, and a site footer with links",
  },

  // Forms (continued)
  {
    id: "feature-flags-panel",
    title: "Feature Flags Panel",
    description: "Feature flag list with a kill-switch toggle and autocomplete search",
    category: "Forms",
    prompt:
      "Feature flag management panel with a kill-switch toggle to disable all flags at once, and an autocomplete search field for finding a specific flag by name",
  },
  {
    id: "inventory-editor",
    title: "Inventory Editor",
    description: "Stock levels editor with stepper-based quantity number inputs",
    category: "Forms",
    prompt:
      "Inventory management form listing products with stepper-based number inputs for adjusting stock quantity",
  },

  // Forms (continued)
  {
    id: "appointment-scheduler",
    title: "Appointment Scheduler",
    description: "Day tabs, a date field, and a time-slot popover",
    category: "Forms",
    prompt:
      "Appointment scheduling flow with Tabs for the available days, an Input for jumping directly to a specific date, and a Popover that shows available time slots when a day is selected",
  },
  {
    id: "compact-toolbar",
    title: "Compact Toolbar",
    description: "Icon button actions, a searchable combobox, and a grouped filters accordion",
    category: "Forms",
    prompt:
      "Compact toolbar with icon buttons for quick actions, a combobox field for searching and selecting an item, and an accordion panel below for grouped advanced filter options",
  },
  {
    id: "secure-verification",
    title: "Secure Verification",
    description: "Two-factor sign-in step with a 6-digit PIN entry and a resend code link",
    category: "Forms",
    prompt:
      "Two-factor authentication verification screen with a 6-digit PinInput for entering the one-time passcode sent by SMS, plus a resend code Button and a Text countdown before it can be clicked again, ending with a SplitScreenExit transition once the code is accepted",
  },

  // Data Display (continued)
  {
    id: "restaurant-reservations-board",
    title: "Restaurant Reservations Board",
    description: "Table reservations across the day and a specials board",
    category: "Data Display",
    prompt:
      "Restaurant operations board showing a Table of reservations across the day broken out by table and time slot, alongside a Card listing today's specials, and a ReservationList of the next arrivals in order",
  },
  {
    id: "metrics-ticker",
    title: "Metrics Ticker",
    description: "Live Stat counters next to a split-flap announcement display",
    category: "Data Display",
    prompt:
      "Live metrics ticker with Stat counters showing real-time stats like active users and orders, and a split-flap display panel cycling through headline announcements",
  },

  // Feedback (continued)
  {
    id: "command-search-palette",
    title: "Command Search Palette",
    description:
      "Command palette with hover previews of guests and tooltip explanations for unavailable commands",
    category: "Feedback",
    prompt:
      "Command palette for a restaurant manager to jump to tonight's reservations, the floor plan, or a guest's profile by typing, with a hover card previewing each guest result and a tooltip on any unavailable command explaining why it can't be run right now",
  },
  {
    id: "delete-confirmation-flow",
    title: "Delete Confirmation Flow",
    description:
      "Delete button disabled behind an explanatory tooltip until acknowledged, then a confirmation dialog before removal",
    category: "Feedback",
    prompt:
      "Delete-item flow where the delete Button starts disabled with a Tooltip explaining that you must check an acknowledgment Checkbox first, and once checked the button becomes enabled and opens a confirmation Dialog warning that the action is permanent before the item is actually removed",
  },

  // Data Display (continued)
  {
    id: "record-detail-panel",
    title: "Record Detail Panel",
    description:
      "Read-only record detail view pairing each field label with its value in a striped spec sheet",
    category: "Data Display",
    prompt:
      "Read-only record detail panel for a single reservation, showing its fields as a DataList of label-and-value pairs — guest name, party size, table, status, booking reference, and created date — laid out as a striped horizontal spec sheet beneath the record title",
  },

  // Feedback (continued)
  {
    id: "integration-handshake",
    title: "Integration Handshake",
    description:
      "Connection status for a multi-party exchange, showing each station and the credential moving between them",
    category: "Feedback",
    prompt:
      "Third-party integration connection screen with a Handshake instrument tracking the exchange between the browser, the identity provider, and the API as named stations with a credential travelling along the active leg, showing a negotiating state while the exchange is in flight and a settled or failed state once it resolves, with a per-station result DataList underneath",
  },

  // Data Display (continued)
  {
    id: "row-actions-menu",
    title: "Row Actions Menu",
    description: "Data table with a per-row overflow button opening a dropdown of row actions",
    category: "Data Display",
    prompt:
      'Data table where each row has a trailing "..." overflow button that opens a DropdownMenu listing row actions like Edit, Duplicate, and Delete',
  },
  {
    id: "live-departures-board",
    title: "Live Departures Board",
    description:
      "Transit-style departures board cycling status announcements with mechanical flaps",
    category: "Data Display",
    prompt:
      "Live departures board for a transit terminal built from a DepartureBoard split-flap display that cycles through a sequence of short status announcements — boarding times, gate changes, and delay notices — styled like an airport or train station board with a mechanical flap animation between each line",
  },

  // Forms (continued)
  {
    id: "modal-form-dialog",
    title: "Modal Form Dialog",
    description:
      "Create-record form inside a modal dialog, with cancel and save actions in the footer",
    category: "Forms",
    prompt:
      "Create-a-new-guest flow where an Add Guest button opens a Dialog containing an editable form — name, email, phone, and a notes field — with Cancel and Save buttons in the dialog footer, the dialog title naming the record being created, and validation errors shown inline beneath each field while the dialog stays open",
  },

  // Data Display (continued)
  {
    id: "activity-log-panel",
    title: "Activity Log Panel",
    description:
      "Scrollable activity feed inside a fixed-height panel that scrolls independently of the page",
    category: "Data Display",
    prompt:
      "Activity log panel showing a long feed of recent events inside a fixed-height ScrollArea, so the feed scrolls independently without scrolling the page itself",
  },
  {
    id: "floor-plan-browser",
    title: "Floor Plan Browser",
    description:
      "Venue, rooms, and tables as an expandable tree with a right-click menu on each table",
    category: "Data Display",
    prompt:
      "Floor plan browser for a restaurant shown as a tree, with the venue at the top, its rooms beneath it, and each room's tables inside, plus a right-click menu on any table to rename it, move it to another room, or take it out of service",
  },
  {
    id: "covers-report",
    title: "Covers Report",
    description: "Covers served per day across a start and end date, with a period total",
    category: "Data Display",
    prompt:
      "Covers report for a restaurant with a DateRangePicker to choose the start and end date of the period, a Table of covers served per day inside that range, and a Stat showing the total covers for the period",
  },

  {
    id: "cited-answer",
    title: "Cited Answer",
    description: "An assistant's reply about last night's service, each claim cited to its record",
    category: "Data Display",
    prompt:
      "Assistant reply for a restaurant manager asking about last night's no-shows, a short answer in a Card where each claim ends with a numbered SourceChip that opens the booking record behind it, such as the party that did not arrive and the deposit that was kept",
  },
  {
    id: "regulars-club-card",
    title: "Regulars Club Card",
    description: "Venue-themed guest loyalty card with tier, points, visits, and member perks",
    category: "Data Display",
    prompt:
      "Regulars Club membership screen for a restaurant guest featuring a venue-themed 3D LoyaltyCard showing the venue name, member name, Gold tier, points balance, visit count, and back-of-card member ID and perks summary, alongside a DataList of recent visits and upcoming rewards",
  },
  {
    id: "deposit-card-preview",
    title: "Deposit Card Preview",
    description:
      "Display-only reservation deposit card preview with masked last four digits and policy summary",
    category: "Data Display",
    prompt:
      "Reservation deposit confirmation screen with a display-only 3D PaymentCard holding sample data — masked card number showing only the last four digits, cardholder name, expiry, deposit-held status badge, and back-of-card cancellation policy summary — paired with a Card listing the reservation date, party size, and deposit amount",
  },

  // Forms (continued)
  {
    id: "menu-item-editor",
    title: "Menu Item Editor",
    description: "Add-a-dish screen with a plate photo, price, description, and dietary tags",
    category: "Forms",
    prompt:
      "Add-a-dish screen for a restaurant menu with a photo upload for the plate, fields for the name and price, a text area for the description, and a tags field for dietary labels like vegan, gluten-free, and contains nuts",
  },
  {
    id: "guest-list-import",
    title: "Guest List Import",
    description:
      "Guest spreadsheet upload with import progress and a table of the rows that need fixing",
    category: "Forms",
    prompt:
      "Guest list import screen where a manager drops in a CSV file exported from their old booking system, watches a progress bar while the rows are checked, and then sees a table of the rows that could not be imported, each with a short tag naming the reason, such as missing phone number or duplicate guest, plus GuestCards previewing the first few guests that did import",
  },

  // Dashboards (continued)
  {
    id: "manager-back-office",
    title: "Manager Back Office",
    description: "Staff app home with a sidebar, a theme toggle, and tonight's headline numbers",
    category: "Dashboards",
    prompt:
      "Back-office home screen for a restaurant manager with a sidebar linking to Reservations, Floor plan, Guests, and Reports, a light and dark theme toggle in the top bar, and tonight's covers, open tables, and no-shows as headline numbers, with a GlobalNav above it for moving between the staff apps",
  },
] as const;

// ---------------------------------------------------------------------------
// Category badge variant mapping
// ---------------------------------------------------------------------------

const CATEGORY_VARIANT: Record<TemplateCategory, "neutral" | "accent" | "success" | "warning"> = {
  Dashboards: "accent",
  Forms: "success",
  "Data Display": "neutral",
  Marketing: "warning",
  Feedback: "accent",
};

// ---------------------------------------------------------------------------
// Component props
// ---------------------------------------------------------------------------

export interface TemplateGalleryProps {
  open: boolean;
  onClose: () => void;
  onSelect: (prompt: string) => void;
}

// ---------------------------------------------------------------------------
// TemplateGallery component
// ---------------------------------------------------------------------------

export function TemplateGallery({ open, onClose, onSelect }: TemplateGalleryProps) {
  if (!open) return null;
  return <TemplateGalleryDialog onClose={onClose} onSelect={onSelect} />;
}

function TemplateGalleryDialog({ onClose, onSelect }: Omit<TemplateGalleryProps, "open">) {
  const [activeCategory, setActiveCategory] = useState<TemplateCategory | "All">("All");
  const [search, setSearch] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Move focus into the search field on mount and restore prior focus on close.
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const id = requestAnimationFrame(() => {
      searchRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(id);
      if (previousFocus && previousFocus.isConnected && previousFocus !== document.body) {
        previousFocus.focus();
      }
    };
  }, []);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  // Trap focus inside dialog
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const focusable = panel.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (!panel.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
        return;
      }

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };

    document.addEventListener("keydown", trap);
    return () => document.removeEventListener("keydown", trap);
  }, []);

  // Filter templates by category and search
  const filteredTemplates = useMemo(() => {
    const searchLower = search.toLowerCase().trim();
    return TEMPLATES.filter((t) => {
      const matchesCategory = activeCategory === "All" || t.category === activeCategory;
      const matchesSearch =
        searchLower === "" ||
        t.title.toLowerCase().includes(searchLower) ||
        t.description.toLowerCase().includes(searchLower);
      return matchesCategory && matchesSearch;
    });
  }, [activeCategory, search]);

  // Count templates per category
  const categoryCounts = useMemo(() => {
    const searchLower = search.toLowerCase().trim();
    const filtered =
      searchLower === ""
        ? TEMPLATES
        : TEMPLATES.filter(
            (t) =>
              t.title.toLowerCase().includes(searchLower) ||
              t.description.toLowerCase().includes(searchLower)
          );
    const counts: Record<string, number> = { All: filtered.length };
    for (const cat of ALL_CATEGORIES) {
      counts[cat] = filtered.filter((t) => t.category === cat).length;
    }
    return counts;
  }, [search]);

  const handleCardClick = useCallback(
    (prompt: string) => {
      onClose();
      onSelect(prompt);
    },
    [onClose, onSelect]
  );

  const handleOverlayClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) {
        onClose();
      }
    },
    [onClose]
  );

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- backdrop overlay; Escape key handled separately
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label="Template gallery"
      >
        {/* Header */}
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <h2 className={styles.title}>Templates</h2>
            <Shortcut keys={shortcutKeys("templates")} className={styles.shortcutHint} />
          </div>
          <Button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close template gallery"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M1 1l12 12M13 1L1 13" />
            </svg>
          </Button>
        </div>

        {/* Body: sidebar + main */}
        <div className={styles.body}>
          {/* Category sidebar */}
          <nav className={styles.sidebar} aria-label="Template categories">
            {(["All", ...ALL_CATEGORIES] as const).map((cat) => (
              <Button
                key={cat}
                type="button"
                className={`${styles.categoryButton} ${activeCategory === cat ? styles.categoryButtonActive : ""}`}
                onClick={() => setActiveCategory(cat)}
                aria-pressed={activeCategory === cat}
              >
                <span>{cat}</span>
                <span className={styles.categoryCount}>{categoryCounts[cat] ?? 0}</span>
              </Button>
            ))}
          </nav>

          {/* Main content */}
          <div className={styles.main}>
            {/* Search */}
            <div className={styles.searchBar}>
              <input
                ref={searchRef}
                type="text"
                className={styles.searchInput}
                placeholder="Search templates..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search templates"
              />
            </div>

            {/* Template grid */}
            <div className={styles.templateGrid}>
              {filteredTemplates.length === 0 ? (
                <EmptyState
                  illustration="gen-templates"
                  kind="no-results"
                  size="sm"
                  heading="No templates match your search"
                  description="Try a different search, or clear it to see every template."
                  action={
                    <Button type="button" onClick={() => setSearch("")}>
                      Clear search
                    </Button>
                  }
                />
              ) : (
                filteredTemplates.map((template, index) => (
                  <Button
                    key={template.id}
                    type="button"
                    className={`${styles.card} ${styles.cardEnter}`}
                    style={{ animationDelay: `${index * 50}ms` }}
                    onClick={() => handleCardClick(template.prompt)}
                  >
                    {/* No aria-label: the name is the visible content (WCAG 2.5.3). The literal
                        spaces keep title, description and category from gluing. */}
                    <h3 className={styles.cardTitle}>{template.title} </h3>
                    <p className={styles.cardDescription}>{template.description} </p>
                    <div className={styles.cardFooter}>
                      <Badge variant={CATEGORY_VARIANT[template.category]} size="sm">
                        {template.category}
                      </Badge>
                    </div>
                  </Button>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

import reactConfig from "@mbe/config/eslint/react";
import playwright from "eslint-plugin-playwright";

const LOCALIZED_FILES = ["src/**/*.{ts,tsx}"];

// Files where every error-variant Alert carries a title (the audit behind
// #11946 found ~66 title-less Alerts repo-wide — too many to ratchet at
// once). Each file moves here as its error Alert(s) get one; the rule
// becomes src/**/*.tsx once the sweep is done.
const ALERT_TITLE_FILES = [
  "src/components/manage-reservation/ChangeBookingDialog.tsx",
  "src/components/manage-reservation/NightOfCard.tsx",
];

// Files whose failed-read error state is ErrorRetryBanner, not a bare Alert (ADR-057: one
// pattern per surface state, with Retry). Each file moves here as it's converted; the rule
// becomes src/**/*.tsx (minus ErrorRetryBanner.tsx's own internals) once the sweep is done.
const NO_BARE_ERROR_ALERT_FILES = ["src/components/availability/AvailabilityDayDrawer.tsx"];

// Files confirmed free of raw <button>/<input>/<select>/etc. (CLAUDE.md:
// "Uses Rialto components exclusively"). mbe-local/prefer-rialto-components is
// repo-wide "warn" (packages/config/eslint/react.js) so a new violation here
// never fails CI lint on its own — the guest-facing golden-hour time filter
// shipped a raw <input type="time"> this way (experience-picker.tsx). Each
// file moves here as it's swept; the rule becomes error on src/**/*.tsx once
// the sweep is done.
const RIALTO_COMPONENTS_FILES = [
  "src/components/golden-hour/experience-picker.tsx",
  "src/components/booking-widget/DatePartySelector.tsx",
];

export default [
  ...reactConfig,
  {
    // scripts/** is Node-context build tooling (console/process, no browser
    // globals) invoked directly via `node`, not part of the app bundle — same
    // exemption packages/rialto/eslint.config.js uses for its own scripts/.
    ignores: ["scripts/**"],
  },
  {
    // This app uses Rialto components exclusively (see CLAUDE.md); native browser
    // dialogs bypass the app's own theming/a11y and must never be used here.
    // See #4987 — window.confirm() in the floor-plan editor bypassed ConfirmDialog.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "confirm", message: "Use rialto ConfirmDialog instead of window.confirm()." },
        { name: "alert", message: "Use a rialto dialog/toast instead of window.alert()." },
        {
          name: "prompt",
          message: "Use a rialto dialog with a form input instead of window.prompt().",
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "window",
          property: "confirm",
          message: "Use rialto ConfirmDialog instead of window.confirm().",
        },
        {
          object: "window",
          property: "alert",
          message: "Use a rialto dialog/toast instead of window.alert().",
        },
        {
          object: "window",
          property: "prompt",
          message: "Use a rialto dialog with a form input instead of window.prompt().",
        },
      ],
    },
  },
  {
    // Localization gate (docs/features/localization): hardcoded UI text is an
    // error in every path already converted to the locale's messages. Each
    // translation change widens LOCALIZED_FILES; it becomes src/** once the
    // whole package is localized.
    files: LOCALIZED_FILES,
    ignores: ["**/*.test.{ts,tsx}", "**/*.stories.tsx"],
    rules: { "mbe-local/no-literal-ui-strings": "error" },
  },
  {
    // The palette builds its entries as objects, where no-literal-ui-strings does
    // not look (#14541).
    files: ["src/hooks/use-command-palette.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Property[key.name=/^(label|group)$/] > Literal.value",
          message: "Palette text is shown to staff: render it with t().",
        },
        {
          selector: "ReturnStatement > ArrayExpression > Literal",
          message: "Palette group names are shown to staff: render them with t().",
        },
        {
          selector: "LogicalExpression > Literal.right",
          message: "Palette group names are shown to staff: render them with t().",
        },
      ],
    },
  },
  {
    // An error Alert with no title is thin (packages/rialto/docs/components/Alert.md
    // § Accessibility: the icon is aria-hidden, so meaning rides on the title
    // and body). See ALERT_TITLE_FILES above.
    files: ALERT_TITLE_FILES,
    rules: { "mbe-local/require-error-alert-title": "error" },
  },
  {
    // A failed read needs Retry, not just a title (ADR-057). See NO_BARE_ERROR_ALERT_FILES above.
    files: NO_BARE_ERROR_ALERT_FILES,
    rules: { "mbe-local/no-bare-error-alert": "error" },
  },
  {
    // See RIALTO_COMPONENTS_FILES above.
    files: RIALTO_COMPONENTS_FILES,
    rules: { "mbe-local/prefer-rialto-components": "error" },
  },
  {
    files: ["src/**/*.tsx"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "mbe-local/require-empty-state-anatomy": "error" },
  },
  {
    // The TonightNoteCard bug: `team.data?.members.some((m) => m.isViewer && m.isOwner)`
    // reads false for a platform admin, who has no membership row at a venue they
    // don't belong to, even though the team API's `viewerCanChangeOwners` already
    // covers owner-or-admin. Scoped to src/** since this is the one place the app
    // re-derives team permission from the raw member list.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "mbe-local/no-member-list-owner-derivation": "error" },
  },
  {
    // A Big Table event holds one reservation per table and cancels them all when the hold
    // is let go, so picking the CANCELLED rows out of a raw reservation list reads those as
    // guest cancellations and inflates every cancellation figure the venue sees (#15647 on
    // the dashboard, the same bug on the Reservations page KPI row and status menu). Scoped
    // to src/** — wherever the app reads a venue's cancellations.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "mbe-local/no-unguarded-cancelled-filter": "error" },
  },
  {
    // The venue slug feeds a guest-facing booking URL: stripping non-ASCII
    // characters without normalizing first silently drops accented letters
    // (e.g. "Café" -> "caf"). Scoped to this file only — the same pre-existing
    // pattern appears elsewhere in the repo (packages/agent-core, services/agent,
    // floor-plan/room-templates.ts, MenusPage.tsx, e2e/journeys) but fixing those
    // is out of scope for this change.
    files: ["src/components/venue-onboarding/generate-slug.ts"],
    rules: { "mbe-local/require-unicode-normalize-before-ascii-strip": "error" },
  },
  {
    // `.date` on an API record is `YYYY-MM-DD`; printed as is it ignores the venue's
    // formatting (the guest drawer's recent reservations, #14499).
    files: ["src/**/*.tsx"],
    ignores: ["**/*.test.tsx"],
    rules: { "mbe-local/no-raw-calendar-date": "error" },
  },
  {
    // react-hook-form's `valueAsNumber` parses the native number input's
    // floating-point grammar, which accepts scientific notation ("1e2" ->
    // 100) and sails straight through a `Number.isInteger` validate — the
    // AddTableDialog.tsx defect this fixed (same class as #14737, #14776).
    // Validate the raw string instead (see table-update.ts's
    // parsePositiveInt); no legitimate use of valueAsNumber remains.
    files: ["src/**/*.tsx"],
    ignores: ["**/*.test.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Property[key.name='valueAsNumber']",
          message:
            "valueAsNumber lets scientific notation ('1e2' -> 100) pass Number.isInteger; validate the raw string (e.g. parsePositiveInt) instead.",
        },
      ],
    },
  },
  {
    // EventsPage.tsx's staff "New Event Inquiry" dialog reimplemented email
    // validation as `.includes("@")`, which accepts "grace@" and other strings
    // the reservations API's z.email() schema rejects: the staff member gets a
    // confusing server error instead of the dialog's own inline message. Every
    // other email field in this app validates with isValidGuestEmail
    // (guest-email.ts), the one place that wraps z.email() so client and
    // server never disagree. Scoped to src/** since this is the only ad-hoc
    // `.includes("@")` email check in this package.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "src/components/booking-widget/guest-email.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name='includes'][arguments.0.value='@']",
          message:
            "Do not hand-roll email validation with .includes('@'); it accepts strings the API's z.email() schema will reject. Use isValidGuestEmail from guest-email.ts instead.",
        },
      ],
    },
  },
  {
    // #14688: offline, TanStack pauses a useQuery read instead of failing it (no
    // error, no data). create-query-hook.ts's readError turns that pause into a real
    // error; a hook or page that calls useQuery directly and skips it draws the pause
    // as an empty result instead. create-query-hook.ts itself defines readError (not
    // imported), so it is the one file exempt from its own rule.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "src/hooks/create-query-hook.ts"],
    rules: { "mbe-local/no-unguarded-use-query": "error" },
  },
  {
    // Playwright spec rules (#11913, ADR-056). Existing violations are
    // recorded in eslint-suppressions.json (per-file, per-rule counts that
    // can only shrink: `eslint --prune-suppressions` after fixing some); a new
    // one fails lint. Pinned by playwright-rules.test.ts.
    plugins: { playwright },
    files: ["e2e/**/*.{ts,tsx}"],
    ignores: ["e2e/fixtures/**", "e2e/**/*.test.{ts,tsx}"],
    languageOptions: {
      parserOptions: { project: "./tsconfig.e2e.json", tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "playwright/missing-playwright-await": "error",
      "playwright/no-networkidle": "error",
      "playwright/no-page-pause": "error",
      "playwright/no-useless-not": "error",
      "playwright/valid-expect": "error",
      "playwright/no-wait-for-timeout": "error",
      "playwright/no-raw-locators": "error",
      "playwright/no-focused-test": "error",
      "playwright/no-skipped-test": "error",
      "@typescript-eslint/no-floating-promises": "error",
      // #12725/#12774: getByRole("paragraph", { name }) shipped, then had to be
      // re-fixed because "paragraph" has no accessible name to filter on.
      "mbe-local/no-nameless-role-filter": "error",
    },
  },
];

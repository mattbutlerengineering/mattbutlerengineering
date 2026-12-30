import { test, expect } from "./fixtures.js";
import { buildDepositEnabledPublicVenueConfigFixture, loadFixture } from "./api-mocks.js";
import { pickBookingDate } from "./booking-date.js";
import { localDay } from "./local-day.js";

// Both surfaces below are gated on `deposit` from GET /public/v1/venues/:slug.
// The shared mockApi() default (api-mocks.ts) synthesizes a *disabled*
// deposit policy — correct as a default, but it means neither surface's
// enabled branch was ever exercised by any spec (#4061). These specs
// override the endpoint with buildDepositEnabledPublicVenueConfigFixture()
// instead of flipping the shared default, so both branches stay covered.

const VENUE_SLUG = "e2e-test-bistro";
const VENUE_NAME = "E2E Test Bistro";

test.describe("CancelReservationDialog fee banner — deposit-enabled venue", () => {
  // Frozen "now" — 6 hours before the mocked reservation's start time,
  // safely inside the fixture's 24h free-cancellation window (see
  // public-venue-config-deposit-enabled-mock.test.ts, which pins the exact
  // fee this combination produces). Freezing the clock — rather than relying
  // on the real reservation fixture's fixed time-of-day vs. whatever time CI
  // happens to run — makes the fee bucket deterministic: without it, "now"
  // could land on either side of the reservation's start time depending on
  // time of day, flipping the asserted fee between "late" and "no-show".
  const FROZEN_NOW = "2026-05-17T12:00:00.000Z";
  const RESERVATION_START = "2026-05-17T18:00:00.000Z";
  const RESERVATION_END = "2026-05-17T19:30:00.000Z";
  const RESERVATION_DATE = "2026-05-17";

  test("renders the staff fee banner: no fee, full deposit refund", async ({ directEntryPage }) => {
    await directEntryPage.clock.setFixedTime(FROZEN_NOW);

    await directEntryPage.route("**/public/v1/venues/*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: buildDepositEnabledPublicVenueConfigFixture() }),
      })
    );

    // Single controlled reservation — same shape as the shared
    // reservations-list.json fixture, with date/startTime/endTime pinned to
    // the frozen "now" above so the fee bucket is deterministic.
    await directEntryPage.route("**/api/v1/reservations?*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            {
              id: "res_e2e_deposit_fee",
              date: RESERVATION_DATE,
              startTime: RESERVATION_START,
              endTime: RESERVATION_END,
              partySize: 4,
              status: "CONFIRMED",
              notes: null,
              cancellationReason: null,
              cancellationNote: null,
              guestName: "Deposit Fee Guest",
              guestEmail: "deposit-fee@example.com",
              guestPhone: "+15551234567",
              guestId: "gst_e2e_001",
              userId: null,
              tableId: "tbl_e2e_001",
              table: {
                id: "tbl_e2e_001",
                name: "Table 1",
                tableNumber: "1",
                capacity: 4,
                minCovers: 1,
                maxCovers: 4,
                location: "Main Floor",
                isActive: true,
                priority: 1,
                status: "AVAILABLE",
                venueId: "ven_e2e_001",
                floorPlanId: "fp_e2e_001",
                shapeMetadata: null,
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
              },
              venueId: "ven_e2e_001",
              createdAt: "2026-05-10T12:00:00.000Z",
              updatedAt: "2026-05-10T12:00:00.000Z",
              occasion: null,
              seatingPreference: null,
            },
          ],
          pagination: {
            page: 1,
            limit: 200,
            total: 1,
            totalPages: 1,
            hasNext: false,
            hasPrev: false,
          },
        }),
      })
    );

    // The deposit this booking holds; the shared mock says there is none. It differs from the
    // venue's $50 policy, so quoting the policy instead of the booking's own deposit fails (#15003).
    await directEntryPage.route("**/api/v1/reservations/*/deposit-status", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            status: "held",
            amountCents: 7500,
            currency: "usd",
            heldAt: "2026-05-10T12:00:00.000Z",
            appliedAt: null,
            refundedAt: null,
            forfeitedAt: null,
          },
        }),
      })
    );

    await directEntryPage.goto("timeline");

    const reservationBlock = directEntryPage.getByTestId(/^reservation-block-/).first();
    await expect(reservationBlock).toBeVisible();
    await reservationBlock.click();

    const sidebar = directEntryPage.getByTestId("reservation-detail-sidebar");
    await expect(sidebar).toBeVisible();

    await sidebar.getByRole("button", { name: "Cancel Reservation" }).click();

    const dialog = directEntryPage.getByRole("dialog");
    await expect(dialog).toBeVisible();

    const feeBanner = dialog.getByTestId("cancellation-fee-banner");
    await expect(feeBanner).toBeVisible();
    // The E2E seed user holds the `admin` permission (in the access token,
    // where Auth0 RBAC puts it), so this is a staff cancel: the server waives
    // the fee and refunds the full deposit, and the quote must say the same
    // (#6335). The guest "late" bucket for this fixture ($25.00 fee, $25.00
    // refund) stays pinned in public-venue-config-deposit-enabled-mock.test.ts
    // and useCancellationQuote.test.ts.
    await expect(feeBanner).toContainText("No cancellation fee — full refund of $75.00");
  });
});

test.describe("Booking widget deposit step — deposit-enabled venue", () => {
  test("reaches the Payment step and renders Stripe Elements once a Stripe key is configured (#4111)", async ({
    directEntryPage,
  }) => {
    await directEntryPage.route("**/public/v1/venues/*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: buildDepositEnabledPublicVenueConfigFixture() }),
      })
    );

    // The guest-recognition lookup fires on email blur — a multi-segment
    // path the single-segment glob above doesn't match. Stub it so it
    // resolves instead of hitting the real network (see
    // booking-widget-calendar.spec.ts, which needs the same stub).
    await directEntryPage.route("**/public/v1/venues/*/guests/recognize*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { recognized: false, firstName: null, visitCount: 0, hasPreferences: false },
        }),
      })
    );

    // The shared holds-create mock in api-mocks.ts returns a fixed
    // `expiresAt` in the past relative to "now" — the hold-expiry timer
    // (useBookingFlow.ts) fires ~1s after confirmation and would reset the
    // flow back to time-slot before the Elements assertions below run (same
    // fix as booking-widget-calendar.spec.ts). Override with a future expiry
    // scoped to this test only.
    await directEntryPage.route("**/public/v1/venues/*/holds", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            id: "hold_e2e_deposit_payment_001",
            venueId: "ven_e2e_001",
            tableId: "tbl_e2e_001",
            date: "2026-05-17",
            startTime: "2026-05-17T18:00:00.000Z",
            endTime: "2026-05-17T19:30:00.000Z",
            partySize: 2,
            sessionId: "sess_e2e_deposit_payment_001",
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            createdAt: new Date().toISOString(),
          },
        }),
      })
    );

    // The server decides the deposit at confirm time and says so in the
    // confirm response; this venue's policy requires one.
    await directEntryPage.route("**/public/v1/venues/*/holds/*/confirm", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: JSON.parse(loadFixture("reservations-list")).data[0],
          depositRequired: true,
        }),
      })
    );

    // PaymentStep (<PaymentElement>) fetches a clientSecret on mount before
    // rendering <Elements options={{ clientSecret }}> (#12870). Stub the
    // backend intent endpoint so PaymentStep mounts Elements without needing
    // STRIPE_SECRET_KEY in this E2E job. Stripe.js validates the clientSecret
    // shape (`${id}_secret_${secret}` with alphanumeric id/secret segments).
    await directEntryPage.route("**/public/v1/venues/*/deposits/payment-intent", (route) =>
      route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            clientSecret: "pi_3E2eDepositPayment001_secret_e2eTestSecret001",
            intentType: "payment",
            depositId: "dep_e2e_deposit_payment_001",
            amountCents: 2500,
            currency: "usd",
          },
        }),
      })
    );

    // Real js.stripe.com still loads over the CDN with the bundled
    // VITE_STRIPE_PUBLISHABLE_KEY (preserving the #4111 key-wiring check).
    // Because the synthetic clientSecret above does not exist in Stripe's
    // test account, stub only Stripe's elements/sessions bootstrap call so
    // <PaymentElement> renders its input iframe instead of unmounting on 404.
    await directEntryPage.route("https://api.stripe.com/v1/elements/sessions*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          session_id: "elements_session_e2e_001",
          config_id: "cfg_e2e_001",
          account_id: "acct_e2e_001",
          business_name: VENUE_NAME,
          merchant_country: "US",
          merchant_currency: "usd",
          merchant_id: "acct_e2e_001",
          merchant_logo_url: null,
          ordered_payment_method_types_and_wallets: ["card"],
          payment_method_preference: {
            object: "payment_method_preference",
            country_code: "US",
            ordered_payment_method_types: ["card"],
            type: "payment_intent",
            payment_intent: {
              id: "pi_3E2eDepositPayment001",
              object: "payment_intent",
              amount: 2500,
              capture_method: "manual",
              client_secret: "pi_3E2eDepositPayment001_secret_e2eTestSecret001",
              confirmation_method: "automatic",
              created: 1700000000,
              currency: "usd",
              livemode: false,
              payment_method: null,
              payment_method_types: ["card"],
              status: "requires_payment_method",
              automatic_payment_methods: { allow_redirects: "never", enabled: true },
            },
          },
          payment_method_specs: [{ type: "card", async: false, fields: [] }],
          card_brand_choice: { eligible: false, preferred_networks: [] },
          apple_pay_preference: { country_code: "US", type: "none" },
          google_pay_preference: { country_code: "US", type: "none" },
          link_settings: {
            link_authenticated_change_event_enabled: false,
            link_bank_incentives_enabled: false,
            link_bank_onboarding_enabled: false,
            link_email_verification_login_enabled: false,
            link_financial_incentives_experiment_enabled: false,
            link_funding_sources: [],
            link_mode: null,
            link_passthrough_mode_enabled: false,
          },
          experiments_data: {
            arb_id: "arb_e2e_001",
            experiment_assignments: {},
          },
          external_payment_method_data: [],
          custom_payment_methods_data: [],
          flags: {},
          unactivated_payment_method_types: [],
          shipping_address_settings: { autocomplete_allowed: false },
          elements_settings: {},
        }),
      })
    );

    await directEntryPage.goto(`book/${VENUE_SLUG}`);
    await expect(directEntryPage.getByRole("heading", { name: VENUE_NAME })).toBeVisible();

    // Step 1: Date & Party
    await pickBookingDate(directEntryPage, localDay(3));
    await directEntryPage.getByRole("button", { name: "Find Available Times" }).click();

    // Step 2: Time — pick the first available slot.
    await directEntryPage.getByRole("option").first().click();

    // Step 3: Guest details
    await directEntryPage.getByLabel("Name").fill("Deposit Payment E2E Guest");
    await directEntryPage.getByLabel("Email").fill("deposit-payment-e2e@example.com");
    await directEntryPage.getByRole("button", { name: "Complete Reservation" }).click();

    // BookingWidget derives its step list purely from useBookingFlow's
    // `depositRequired`, resolved at confirm time by `effectiveDepositPolicy`
    // (#4975) — which requires BOTH the venue's deposit policy AND a
    // `stripePublishableKey`. Before #4111, `.github/workflows/e2e.yml`
    // never set VITE_STRIPE_PUBLISHABLE_KEY, so the verdict here was always
    // "no deposit" and the flow landed on Confirmation. With the key now
    // wired into this job's env, the verdict flips and the flow lands on
    // Payment instead — this assertion would fail loudly (not silently pass)
    // if the key stopped reaching the client bundle.
    const stepsList = directEntryPage.getByRole("list", { name: "Progress steps" });
    await expect(stepsList.getByText("Payment")).toBeVisible();

    // Stripe Elements (PaymentStep.tsx) mounts a real iframe once
    // loadStripe() resolves against the real Stripe.js CDN — confirming the
    // publishable key actually reached the client and Stripe initialized.
    // Scoped to the labelled card-input container so it can't collide with
    // any other iframe on the page. Given a longer timeout than the default
    // 5s: this is a real network round trip to js.stripe.com, not a mock.
    const cardElementContainer = directEntryPage.getByTestId("card-details-element");
    await expect(cardElementContainer).toBeVisible();
    await expect(cardElementContainer.getByTitle(/input frame/)).toBeVisible({ timeout: 15_000 });

    // Deliberately stops here. PaymentStep (<PaymentElement>, #12870) calls
    // POST /public/v1/venues/:slug/deposits/payment-intent on mount to obtain a
    // clientSecret, which is stubbed above (along with Stripe's elements/sessions
    // lookup) because this E2E job does not provision STRIPE_SECRET_KEY on the
    // reservations-api backend. Driving an actual card submission would still
    // require a real server-minted PaymentIntent — "Elements rendered" is the
    // honest stopping point.
  });
});

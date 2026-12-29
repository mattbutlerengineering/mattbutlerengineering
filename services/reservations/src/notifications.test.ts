import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// NOTE: sendThankYouEmail security tests have moved to src/notifications/resend-adapter.test.ts

// ─── Module-level send mock — captured at factory time so all test groups see it ───

const sendEmailMock = vi.fn().mockResolvedValue({ id: "email-id-123" });

vi.mock("resend", () => {
  const ResendMock = vi.fn().mockImplementation(function (
    this: Record<string, unknown>,
    apiKey: string
  ) {
    this._apiKey = apiKey;
    this.emails = { send: sendEmailMock };
  });
  return { Resend: ResendMock };
});

vi.mock("./notifications/index.js", () => {
  const ResendNotificationAdapterMock = vi.fn().mockImplementation(function (
    this: Record<string, unknown>,
    config: unknown
  ) {
    this._config = config;
  });
  const TwilioSmsAdapterMock = vi.fn();
  const NotificationDispatcherMock = vi.fn().mockImplementation(function (
    this: Record<string, unknown>,
    deps: unknown
  ) {
    this._deps = deps;
  });
  return {
    ResendNotificationAdapter: ResendNotificationAdapterMock,
    TwilioSmsAdapter: TwilioSmsAdapterMock,
    NotificationDispatcher: NotificationDispatcherMock,
  };
});

vi.mock("./services/database.js", () => ({ prisma: {} }));
vi.mock("./services/venue-phone-country.js", () => ({
  getPhoneCountry: async (_db: unknown, venueId: string) => (venueId === "venue-au" ? "AU" : null),
}));

// Import lazily so we can control env vars before module evaluates
async function importNotifications() {
  return import("./notifications.js");
}

describe("createResendAdapter", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    Object.keys(process.env).forEach((key) => {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    });
    Object.assign(process.env, originalEnv);
  });

  it("returns a ResendNotificationAdapter when RESEND_API_KEY is set", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.EMAIL_FROM = "test@example.com";
    process.env.MANAGE_BASE_URL = "https://example.com";

    const { createResendAdapter } = await importNotifications();
    const adapter = createResendAdapter();

    const { ResendNotificationAdapter } = await import("./notifications/index.js");
    expect(ResendNotificationAdapter).toHaveBeenCalledWith(
      expect.objectContaining({
        fromAddress: "test@example.com",
        manageBaseUrl: "https://example.com",
      })
    );
    expect(adapter).toBeDefined();
  });

  it("returns a ResendNotificationAdapter with null resend client when RESEND_API_KEY is missing", async () => {
    delete process.env.RESEND_API_KEY;
    process.env.EMAIL_FROM = "noreply@example.com";
    process.env.MANAGE_BASE_URL = "https://example.com";

    const { createResendAdapter } = await importNotifications();
    const adapter = createResendAdapter();

    const { ResendNotificationAdapter } = await import("./notifications/index.js");
    expect(ResendNotificationAdapter).toHaveBeenCalledWith(
      expect.objectContaining({
        resend: null,
      })
    );
    expect(adapter).toBeDefined();
  });

  it("uses default values for EMAIL_FROM and MANAGE_BASE_URL when not set", async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    delete process.env.MANAGE_BASE_URL;

    const { createResendAdapter } = await importNotifications();
    createResendAdapter();

    const { ResendNotificationAdapter } = await import("./notifications/index.js");
    expect(ResendNotificationAdapter).toHaveBeenCalledWith(
      expect.objectContaining({
        fromAddress: "reservations@mattbutlerengineering.com",
        manageBaseUrl: "https://mattbutlerengineering.com",
      })
    );
  });

  // ── #4517: the unsubscribe link needs the API origin, not the web origin ──
  it("passes PUBLIC_API_BASE_URL through as publicApiBaseUrl", async () => {
    delete process.env.RESEND_API_KEY;
    process.env.MANAGE_BASE_URL = "https://web.example.com";
    process.env.PUBLIC_API_BASE_URL = "https://api.example.com";

    const { createResendAdapter } = await importNotifications();
    createResendAdapter();

    const { ResendNotificationAdapter } = await import("./notifications/index.js");
    expect(ResendNotificationAdapter).toHaveBeenCalledWith(
      expect.objectContaining({
        manageBaseUrl: "https://web.example.com",
        publicApiBaseUrl: "https://api.example.com",
      })
    );
  });

  it("passes publicApiBaseUrl: null when PUBLIC_API_BASE_URL is unset, never the manage base", async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.PUBLIC_API_BASE_URL;
    process.env.MANAGE_BASE_URL = "https://web.example.com";

    const { createResendAdapter } = await importNotifications();
    createResendAdapter();

    const { ResendNotificationAdapter } = await import("./notifications/index.js");
    expect(ResendNotificationAdapter).toHaveBeenCalledWith(
      expect.objectContaining({
        publicApiBaseUrl: null,
      })
    );
  });

  it("builds the Resend client with the API key when provided", async () => {
    process.env.RESEND_API_KEY = "re_live_secretkey";

    const { createResendAdapter } = await importNotifications();
    createResendAdapter();

    const { Resend } = await import("resend");
    expect(Resend).toHaveBeenCalledWith("re_live_secretkey");
  });
});

describe("createNotificationPort", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.keys(process.env).forEach((key) => {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    });
    Object.assign(process.env, originalEnv);
  });

  it("wires the email adapter and manage base URL into the dispatcher, with smsAdapter null when Twilio env vars are unset", async () => {
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_FROM_NUMBER;
    process.env.MANAGE_BASE_URL = "https://web.example.com";

    const { createNotificationPort } = await importNotifications();
    const dispatcher = createNotificationPort();

    const { NotificationDispatcher } = await import("./notifications/index.js");
    expect(NotificationDispatcher).toHaveBeenCalledWith(
      expect.objectContaining({
        emailAdapter: expect.anything(),
        smsAdapter: null,
        smsManageBaseUrl: "https://web.example.com",
      })
    );
    expect(dispatcher).toBeDefined();
  });

  it("wires a TwilioSmsAdapter when all three TWILIO_* env vars are set", async () => {
    process.env.TWILIO_ACCOUNT_SID = "AC_test_sid";
    process.env.TWILIO_AUTH_TOKEN = "test_auth_token";
    process.env.TWILIO_FROM_NUMBER = "+15555550100";

    const { createNotificationPort } = await importNotifications();
    createNotificationPort();

    const { NotificationDispatcher } = await import("./notifications/index.js");
    expect(NotificationDispatcher).toHaveBeenCalledWith(
      expect.objectContaining({
        smsAdapter: expect.anything(),
      })
    );
  });

  it("texts the guest at the number with the venue's country code (#14734)", async () => {
    process.env.TWILIO_ACCOUNT_SID = "AC_test_sid";
    process.env.TWILIO_AUTH_TOKEN = "test_auth_token";
    process.env.TWILIO_FROM_NUMBER = "+15555550100";
    const sendClosureNotice = vi.fn().mockResolvedValue(undefined);
    const { NotificationDispatcher, TwilioSmsAdapter } = await import("./notifications/index.js");
    vi.mocked(TwilioSmsAdapter).mockImplementation(function () {
      return { sendClosureNotice } as unknown as InstanceType<typeof TwilioSmsAdapter>;
    });

    const { createNotificationPort } = await importNotifications();
    createNotificationPort();
    const { smsAdapter } = vi.mocked(NotificationDispatcher).mock.lastCall![0];
    const { runWithVenueContext } = await import("./services/venue-context-store.js");
    await runWithVenueContext("venue-au", async () =>
      smsAdapter!.sendClosureNotice({ to: "0412 345 678", body: "Closed tonight" })
    );

    expect(sendClosureNotice).toHaveBeenCalledWith({
      to: "+61412345678",
      body: "Closed tonight",
    });
  });

  it("leaves smsAdapter null when only some TWILIO_* env vars are set", async () => {
    process.env.TWILIO_ACCOUNT_SID = "AC_test_sid";
    delete process.env.TWILIO_AUTH_TOKEN;
    process.env.TWILIO_FROM_NUMBER = "+15555550100";

    const { createNotificationPort } = await importNotifications();
    createNotificationPort();

    const { NotificationDispatcher } = await import("./notifications/index.js");
    expect(NotificationDispatcher).toHaveBeenCalledWith(
      expect.objectContaining({
        smsAdapter: null,
      })
    );
  });
});

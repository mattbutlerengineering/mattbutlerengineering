import { describe, it, expect } from "vitest";
import { StreamRequestError } from "@mbe/api-client/streaming";
import { defaultT } from "../i18n/default-t.js";
import { localeRuntime } from "../i18n/runtime.js";
import enUS from "../i18n/catalogs/en-US.json";
import esMX from "../i18n/catalogs/es-MX.json";
import frCA from "../i18n/catalogs/fr-CA.json";
import { plainChatErrors } from "./plain-chat-errors.js";

async function drain(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const value of iterable) out.push(value);
  return out;
}

const ASK = { url: "/agent", body: { messages: [] } };
const CONFIRM = { url: "/agent", body: { messages: [], actionConfirm: { actionId: "a" } } };

localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
localeRuntime.i18n.addResourceBundle("fr-CA", "translation", frCA, true, true);

async function failureOf(error: unknown, request = ASK, locale = "en-US"): Promise<Error> {
  const stream = plainChatErrors(
    async function* () {
      yield { type: "text" };
      throw error;
    },
    localeRuntime.i18n.getFixedT(locale),
    locale
  );
  return drain(stream(request)).then(
    () => {
      throw new Error("expected the stream to fail");
    },
    (caught: Error) => caught
  );
}

const refused = (
  status: number,
  extra: { problemType?: string; retryAfterSeconds?: number } = {}
) => new StreamRequestError("Request failed: server detail", { status, ...extra });

const OFFLINE = "Couldn't reach chat. Check your connection, then try again.";
const UNAVAILABLE = "Chat isn't working right now. Wait a minute, then try again.";
const UNSURE =
  "The connection was lost before the change was confirmed. It may have been saved, so check before trying again.";

describe("plainChatErrors", () => {
  it("passes lines through", async () => {
    const stream = plainChatErrors(
      async function* () {
        yield { type: "text" };
      },
      defaultT,
      "en-US"
    );

    await expect(drain(stream(ASK))).resolves.toEqual([{ type: "text" }]);
  });

  it.each(["Failed to fetch", "network error", "Load failed"])(
    "replaces the browser's %s with what to do",
    async (message) => {
      expect((await failureOf(new TypeError(message))).message).toBe(OFFLINE);
    }
  );

  it("says how long the hourly limit lasts", async () => {
    const error = await failureOf(refused(429, { retryAfterSeconds: 1210 }));

    expect(error.message).toBe("You've reached the chat limit. Try again in 21 minutes.");
  });

  it("rounds a short wait up to one minute", async () => {
    const error = await failureOf(refused(429, { retryAfterSeconds: 12 }));

    expect(error.message).toBe("You've reached the chat limit. Try again in 1 minute.");
  });

  it("names no time when the server sends none", async () => {
    const error = await failureOf(refused(429));

    expect(error.message).toBe("You've reached the chat limit. Try again later.");
  });

  it("says chat is paused when the daily ceiling is reached", async () => {
    const error = await failureOf(
      refused(503, { problemType: "urn:mbe:problem:gen-spend-ceiling-reached" })
    );

    expect(error.message).toBe("Chat is paused for today. You can still make changes by hand.");
  });

  it("asks an expired session to sign in again", async () => {
    expect((await failureOf(refused(401))).message).toBe(
      "Your sign-in has expired. Reload the page to sign in again."
    );
  });

  it("points a rejected request at New chat", async () => {
    expect((await failureOf(refused(400))).message).toBe(
      "Chat couldn't send that. Start a new chat, then try again."
    );
  });

  it.each([403, 500, 502, 503])("hides the server's detail for a %i", async (status) => {
    expect((await failureOf(refused(status))).message).toBe(UNAVAILABLE);
  });

  it.each([
    ["a lost connection", new TypeError("network error")],
    ["a server error", refused(500)],
    ["a gateway timeout", refused(504)],
  ])("warns that a confirmed change may have saved after %s", async (_name, thrown) => {
    expect((await failureOf(thrown, CONFIRM)).message).toBe(UNSURE);
  });

  it("does not warn about a save when the server refused the confirm outright", async () => {
    const error = await failureOf(refused(429), CONFIRM);

    expect(error.message).toBe("You've reached the chat limit. Try again later.");
  });

  it.each(["AbortError", "GenStreamError"])("leaves a %s as it is", async (name) => {
    const original = Object.assign(new Error("as sent"), { name });

    expect(await failureOf(original)).toBe(original);
  });

  const agentError = (code?: string) =>
    Object.assign(new Error("agent's English"), { name: "GenStreamError", code });

  it.each([
    ["es-MX", "unsureSave", esMX.chat.errors.agent.unsureSave],
    ["es-MX", "partialSave", esMX.chat.errors.agent.partialSave],
    ["es-MX", "saved", esMX.chat.errors.agent.saved],
    ["fr-CA", "noOutput", frCA.chat.errors.agent.noOutput],
    ["fr-CA", "busy", frCA.chat.errors.agent.busy],
    ["fr-CA", "failed", frCA.chat.errors.agent.failed],
  ])("words the agent's mid-stream failure in %s: %s", async (locale, code, expected) => {
    const error = await failureOf(agentError(code), ASK, locale);

    expect(error.message).toBe(expected);
    expect(expected).not.toBe(enUS.chat.errors.agent[code as keyof typeof enUS.chat.errors.agent]);
  });

  // #11470: the line names what was saved, from the step data.
  const halfSaved = (steps: unknown) => Object.assign(agentError("partialSave"), { steps });

  it.each(["es-MX", "fr-CA"])("names each saved step in %s", async (locale) => {
    const catalog = (locale === "es-MX" ? esMX : frCA).chat.errors.agent;
    const message = async (steps: unknown) =>
      (await failureOf(halfSaved(steps), ASK, locale)).message;

    expect(await message({ confirmed: true })).toBe(catalog.partialSaveConfirmed);
    expect(await message({ table: "T4" })).toBe(
      catalog.partialSaveMoved.replace("{{table}}", "T4")
    );
    expect(await message({ confirmed: true, table: "T4" })).toBe(
      catalog.partialSaveConfirmedMoved.replace("{{table}}", "T4")
    );
  });

  // #11483: the table label is usually the full name, so the line adds no noun.
  it.each([
    ["en-US", enUS, "Table 1", /table table/i],
    ["es-MX", esMX, "Mesa 1", /mesa mesa/i],
    ["fr-CA", frCA, "Table 1", /table table/i],
  ])("does not double the table noun in %s", (_locale, catalog, name, doubled) => {
    const { partialSaveMoved, partialSaveConfirmedMoved } = catalog.chat.errors.agent;

    for (const line of [partialSaveMoved, partialSaveConfirmedMoved]) {
      expect(line.replace("{{table}}", name)).toContain(name);
      expect(line.replace("{{table}}", name)).not.toMatch(doubled);
    }
  });

  it.each([undefined, null, "T4", {}, { confirmed: "yes", table: 4 }, { table: "" }])(
    "falls back to the unnamed partial-save line for steps %j",
    async (steps) => {
      const error = await failureOf(halfSaved(steps), ASK, "es-MX");

      expect(error.message).toBe(esMX.chat.errors.agent.partialSave);
    }
  );

  it.each(["en-US", "en-GB"])("keeps the agent's own words in %s", async (locale) => {
    const original = agentError("partialSave");

    expect(await failureOf(original, ASK, locale)).toBe(original);
  });

  it.each([undefined, "somethingNew", "toString"])(
    "keeps a failure it cannot name (code %s), which may warn about a save",
    async (code) => {
      const original = agentError(code);

      expect(await failureOf(original, ASK, "es-MX")).toBe(original);
    }
  );

  it("keeps the original as the cause", async () => {
    const original = new TypeError("Failed to fetch");

    expect((await failureOf(original)).cause).toBe(original);
  });
});

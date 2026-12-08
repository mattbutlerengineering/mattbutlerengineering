import { describe, it, expect } from "vitest";
import { StreamRequestError } from "@mbe/api-client/streaming";
import { defaultT } from "../i18n/default-t.js";
import { plainChatErrors } from "./plain-chat-errors.js";

async function drain(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const value of iterable) out.push(value);
  return out;
}

const ASK = { url: "/agent", body: { messages: [] } };
const CONFIRM = { url: "/agent", body: { messages: [], actionConfirm: { actionId: "a" } } };

async function failureOf(error: unknown, request = ASK): Promise<Error> {
  const stream = plainChatErrors(async function* () {
    yield { type: "text" };
    throw error;
  }, defaultT);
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
    const stream = plainChatErrors(async function* () {
      yield { type: "text" };
    }, defaultT);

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

  it("keeps the original as the cause", async () => {
    const original = new TypeError("Failed to fetch");

    expect((await failureOf(original)).cause).toBe(original);
  });
});

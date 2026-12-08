import { createElement, type ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import { localeRuntime } from "../i18n/runtime.js";
import esMX from "../i18n/catalogs/es-MX.json";
import {
  navigateAfterConfirm,
  refreshAfterConfirm,
  useRefreshingChatStream,
} from "./useRefreshingChatStream.js";

async function* lines(...values: unknown[]) {
  for (const value of values) yield value;
}

async function drain(iterable: AsyncIterable<unknown>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const value of iterable) out.push(value);
  return out;
}

describe("useRefreshingChatStream", () => {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(MemoryRouter, null, children)
    );

  it("fails in staff wording when the request never reaches the server (#11438)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const { result } = renderHook(() => useRefreshingChatStream(), { wrapper });

    await expect(drain(result.current({ url: "/agent", body: {} }))).rejects.toThrow(
      "Couldn't reach chat. Check your connection, then try again."
    );
    vi.unstubAllGlobals();
  });

  it("words the agent's mid-stream failure in the dashboard locale (#11451)", async () => {
    localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
    await localeRuntime.i18n.changeLanguage("es-MX");
    const line = JSON.stringify({ $genError: "The assistant is busy.", code: "busy" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(`\n${line}\n`)));
    const { result } = renderHook(() => useRefreshingChatStream(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(I18nextProvider, { i18n: localeRuntime.i18n }, wrapper({ children })),
    });

    await expect(drain(result.current({ url: "/agent", body: {} }))).rejects.toThrow(
      esMX.chat.errors.agent.busy
    );

    vi.unstubAllGlobals();
    await localeRuntime.i18n.changeLanguage("en-US");
  });
});

describe("refreshAfterConfirm", () => {
  it("passes every line through and refreshes once a confirmed action's stream ends", async () => {
    const refresh = vi.fn();
    const stream = refreshAfterConfirm(() => lines({ type: "text" }, { type: "done" }), refresh);

    const out = await drain(
      stream({ url: "/agent", body: { messages: [], actionConfirm: { actionId: "a" } } })
    );

    expect(out).toEqual([{ type: "text" }, { type: "done" }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not refresh after an ordinary message", async () => {
    const refresh = vi.fn();
    const stream = refreshAfterConfirm(() => lines({ type: "text" }), refresh);

    await drain(stream({ url: "/agent", body: { messages: [] } }));

    expect(refresh).not.toHaveBeenCalled();
  });

  it("still refreshes when a confirmed action's stream fails, since the write may have run", async () => {
    const refresh = vi.fn();
    const failing = async function* () {
      yield { type: "text" };
      throw new Error("socket closed");
    };
    const stream = refreshAfterConfirm(failing, refresh);

    await expect(
      drain(stream({ url: "/agent", body: { actionConfirm: { actionId: "a" } } }))
    ).rejects.toThrow("socket closed");
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

const confirm = (toolName: string, toolInput: unknown = {}) => ({
  messages: [],
  actionConfirm: { actionId: "a", toolName, toolInput },
});

describe("navigateAfterConfirm", () => {
  const complete = (tool: string) => ({ type: "tool_status", tool, status: "complete" });

  it("goes to the changed resource's page once the confirmed tool completes", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () =>
        lines(
          { type: "tool_status", tool: "close_dates", status: "running" },
          complete("close_dates")
        ),
      navigate,
      () => "/timeline"
    );

    await drain(stream({ url: "/agent", body: confirm("close_dates") }));

    expect(navigate).toHaveBeenCalledExactlyOnceWith("/availability/closures");
  });

  it("builds the link from the input the user confirmed", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () => lines(complete("modify_reservation")),
      navigate,
      () => "/guests"
    );

    await drain(
      stream({ url: "/agent", body: confirm("modify_reservation", { reservationId: "res_9" }) })
    );

    expect(navigate).toHaveBeenCalledExactlyOnceWith("/timeline?selected=res_9");
  });

  it("stays on the chat page so the saved card is seen (#11050)", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () => lines(complete("close_dates")),
      navigate,
      () => "/chat"
    );

    await drain(stream({ url: "/agent", body: confirm("close_dates") }));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not navigate for an ordinary message", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () => lines(complete("close_dates")),
      navigate,
      () => "/"
    );

    await drain(stream({ url: "/agent", body: { messages: [] } }));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not navigate when the confirmed tool never completed", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () => lines({ type: "text" }),
      navigate,
      () => "/"
    );

    await drain(stream({ url: "/agent", body: confirm("close_dates") }));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not navigate when the server refused the tool", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () =>
        lines(
          { type: "permission_denied", toolName: "close_dates", reason: "no" },
          complete("close_dates")
        ),
      navigate,
      () => "/"
    );

    await drain(stream({ url: "/agent", body: confirm("close_dates") }));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not navigate when the tool reports its own failure", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () => lines({ type: "tool_status", tool: "close_dates", status: "complete", failed: true }),
      navigate,
      () => "/"
    );

    await drain(stream({ url: "/agent", body: confirm("close_dates") }));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not navigate when the stream fails part way", async () => {
    const navigate = vi.fn();
    const failing = async function* () {
      yield complete("close_dates");
      throw new Error("socket closed");
    };
    const stream = navigateAfterConfirm(failing, navigate, () => "/");

    await expect(drain(stream({ url: "/agent", body: confirm("close_dates") }))).rejects.toThrow(
      "socket closed"
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it("stays put when already on the destination", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () => lines(complete("close_dates")),
      navigate,
      () => "/availability/closures"
    );

    await drain(stream({ url: "/agent", body: confirm("close_dates") }));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("stays put for a tool with no page of its own", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () => lines(complete("render_component")),
      navigate,
      () => "/"
    );

    await drain(stream({ url: "/agent", body: confirm("render_component") }));

    expect(navigate).not.toHaveBeenCalled();
  });

  it("ignores a completion for a different tool than the one confirmed", async () => {
    const navigate = vi.fn();
    const stream = navigateAfterConfirm(
      () => lines(complete("search_guests")),
      navigate,
      () => "/"
    );

    await drain(stream({ url: "/agent", body: confirm("close_dates") }));

    expect(navigate).not.toHaveBeenCalled();
  });
});

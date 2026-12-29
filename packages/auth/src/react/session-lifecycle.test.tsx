// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ErrorTimeout } from "oidc-client-ts";

const mockUseAuth = vi.fn();

vi.mock("react-oidc-context", () => ({
  useAuth: () => mockUseAuth(),
}));

import { SessionLifecycleProvider } from "./session-lifecycle.js";
import { useSessionLifecycle } from "./session-lifecycle-context.js";

type Listener = () => void;

/** Minimal stand-in for oidc-client-ts's UserManagerEvents. */
function makeEvents() {
  const listeners: Record<string, Set<Listener>> = {
    expired: new Set(),
    loaded: new Set(),
    unloaded: new Set(),
  };
  return {
    addAccessTokenExpired: vi.fn((cb: Listener) => listeners.expired!.add(cb)),
    removeAccessTokenExpired: vi.fn((cb: Listener) => listeners.expired!.delete(cb)),
    addUserLoaded: vi.fn((cb: Listener) => listeners.loaded!.add(cb)),
    removeUserLoaded: vi.fn((cb: Listener) => listeners.loaded!.delete(cb)),
    addUserUnloaded: vi.fn((cb: Listener) => listeners.unloaded!.add(cb)),
    removeUserUnloaded: vi.fn((cb: Listener) => listeners.unloaded!.delete(cb)),
    fireUnloaded: () => listeners.unloaded!.forEach((cb) => cb()),
    fireExpired: () => listeners.expired!.forEach((cb) => cb()),
    fireLoaded: () => listeners.loaded!.forEach((cb) => cb()),
    listenerCount: (name?: string) =>
      name ? listeners[name]!.size : listeners.expired!.size + listeners.loaded!.size,
  };
}

function Probe() {
  const { expired } = useSessionLifecycle();
  return <span data-testid="expired">{String(expired)}</span>;
}

describe("SessionLifecycleProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports expired=false by default and without a provider", () => {
    render(<Probe />);
    expect(screen.getByTestId("expired")).toHaveTextContent("false");
  });

  it("flips expired to true when the access token expires", () => {
    const events = makeEvents();
    mockUseAuth.mockReturnValue({ events });

    render(
      <SessionLifecycleProvider>
        <Probe />
      </SessionLifecycleProvider>
    );

    expect(screen.getByTestId("expired")).toHaveTextContent("false");
    act(() => events.fireExpired());
    expect(screen.getByTestId("expired")).toHaveTextContent("true");
  });

  it("clears expired when a new user session is loaded", () => {
    const events = makeEvents();
    mockUseAuth.mockReturnValue({ events });

    render(
      <SessionLifecycleProvider>
        <Probe />
      </SessionLifecycleProvider>
    );

    act(() => events.fireExpired());
    expect(screen.getByTestId("expired")).toHaveTextContent("true");
    act(() => events.fireLoaded());
    expect(screen.getByTestId("expired")).toHaveTextContent("false");
  });

  it("unsubscribes every listener on unmount", () => {
    const events = makeEvents();
    mockUseAuth.mockReturnValue({ events });

    const { unmount } = render(
      <SessionLifecycleProvider>
        <Probe />
      </SessionLifecycleProvider>
    );
    expect(events.listenerCount()).toBe(2);
    unmount();
    expect(events.listenerCount()).toBe(0);
    expect(events.removeAccessTokenExpired).toHaveBeenCalledOnce();
    expect(events.removeUserLoaded).toHaveBeenCalledOnce();
  });

  it("renders children and stays inert when the context exposes no events (SSR shape)", () => {
    mockUseAuth.mockReturnValue({ events: undefined });

    render(
      <SessionLifecycleProvider>
        <Probe />
      </SessionLifecycleProvider>
    );

    expect(screen.getByTestId("expired")).toHaveTextContent("false");
  });
});

describe("SessionLifecycleProvider when another tab signs out (#14661)", () => {
  const KEY = "oidc.user:https://test.auth0.com:client-abc";
  const removeUser = vi.fn().mockResolvedValue(undefined);

  /** What this tab hears when another one removes `key`. */
  const removedElsewhere = (key: string | null) =>
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key, newValue: null, storageArea: window.localStorage })
      );
    });

  beforeEach(() => {
    window.localStorage.clear();
    removeUser.mockClear();
    mockUseAuth.mockReturnValue({
      events: makeEvents(),
      settings: { authority: "https://test.auth0.com", client_id: "client-abc" },
      user: { access_token: "t" },
      removeUser,
    });
  });

  it("signs this tab out when the stored user is removed", () => {
    render(<SessionLifecycleProvider>{null}</SessionLifecycleProvider>);
    removedElsewhere(KEY);
    expect(removeUser).toHaveBeenCalledTimes(1);
  });

  it("signs this tab out when all storage is cleared", () => {
    render(<SessionLifecycleProvider>{null}</SessionLifecycleProvider>);
    removedElsewhere(null);
    expect(removeUser).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys", () => {
    render(<SessionLifecycleProvider>{null}</SessionLifecycleProvider>);
    removedElsewhere("oidc.user:https://test.auth0.com:other-app");
    removedElsewhere("theme");
    expect(removeUser).not.toHaveBeenCalled();
  });

  it("leaves a new sign-in alone when the news of the sign-out arrives late", () => {
    render(<SessionLifecycleProvider>{null}</SessionLifecycleProvider>);
    window.localStorage.setItem(KEY, "{}");
    removedElsewhere(KEY);
    expect(removeUser).not.toHaveBeenCalled();
  });

  it("stops listening on unmount", () => {
    const { unmount } = render(<SessionLifecycleProvider>{null}</SessionLifecycleProvider>);
    unmount();
    removedElsewhere(KEY);
    expect(removeUser).not.toHaveBeenCalled();
  });
});

describe("a renewal that could not reach the provider", () => {
  const signedIn = { access_token: "token" };
  const networkError = () => ({
    source: "renewSilent",
    message: "Failed to fetch",
    innerError: new TypeError("Failed to fetch"),
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const show = (state: object) => {
    const signinSilent = vi.fn();
    const at = (next: object) => {
      mockUseAuth.mockReturnValue({ signinSilent, ...next });
      return (
        <SessionLifecycleProvider>
          <Probe />
        </SessionLifecycleProvider>
      );
    };
    const view = render(at(state));
    return { signinSilent, update: (next: object) => view.rerender(at(next)), view };
  };

  const wait = () => act(() => vi.advanceTimersByTimeAsync(60_000));

  it("is tried again, once per failure, until it works", async () => {
    const { signinSilent, update } = show({ user: signedIn, error: networkError() });
    expect(signinSilent).not.toHaveBeenCalled();
    await wait();
    expect(signinSilent).toHaveBeenCalledTimes(1);

    update({ user: signedIn, error: { ...networkError(), source: "signinSilent" } });
    await wait();
    expect(signinSilent).toHaveBeenCalledTimes(2);

    update({
      user: signedIn,
      error: { source: "signinSilent", innerError: new ErrorTimeout("Network timed out") },
    });
    await wait();
    expect(signinSilent).toHaveBeenCalledTimes(3);

    update({ user: signedIn, error: undefined });
    await wait();
    expect(signinSilent).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["ends again a session that was signed out while it was under way", true, 1],
    ["leaves the session it renewed alone", false, 0],
  ])("%s", async (_name, signsOut, removals) => {
    const events = makeEvents();
    const removeUser = vi.fn();
    const { signinSilent } = show({ user: signedIn, error: networkError(), events, removeUser });
    signinSilent.mockImplementation(async () => {
      if (signsOut) events.fireUnloaded();
    });

    await wait();

    expect(removeUser).toHaveBeenCalledTimes(removals);
    expect(events.listenerCount("unloaded")).toBe(0);
  });

  it.each([
    ["the provider refused", { source: "renewSilent", innerError: new Error("invalid_grant") }],
    ["an interactive sign-in failed", { ...networkError(), source: "signinRedirect" }],
    ["a background sign-out failed", { ...networkError(), source: "signoutSilent" }],
  ])("is left alone when %s", async (_name, error) => {
    const { signinSilent } = show({ user: signedIn, error });

    await wait();

    expect(signinSilent).not.toHaveBeenCalled();
  });

  it("is not tried again after signing out or leaving", async () => {
    const error = networkError();
    const signedOut = show({ user: signedIn, error });
    signedOut.update({ user: null, error });
    await wait();
    expect(signedOut.signinSilent).not.toHaveBeenCalled();
    signedOut.view.unmount();

    const left = show({ user: signedIn, error });
    left.view.unmount();
    await wait();
    expect(left.signinSilent).not.toHaveBeenCalled();
  });
});

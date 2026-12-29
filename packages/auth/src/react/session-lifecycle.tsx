import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useAuth as useOIDCAuth } from "react-oidc-context";
import { isUnansweredRenewal } from "./auth-error.js";
import { SessionLifecycleContext } from "./session-lifecycle-context.js";
import type { SessionLifecycleState } from "./session-lifecycle-context.js";

/** Pause before asking again when a renewal could not reach the provider. */
const RENEWAL_RETRY_MS = 10_000;

/**
 * Follows a sign-out made in another tab, and
 * subscribes to oidc-client-ts's `accessTokenExpired` / `userLoaded` events and
 * publishes the derived `expired` flag through `SessionLifecycleContext`.
 * Mounted by `AuthProvider` inside the OIDC provider; see the context module
 * for why this signal exists.
 */
export function SessionLifecycleProvider({ children }: { readonly children: ReactNode }) {
  const { events, settings, removeUser, signinSilent, user, error } = useOIDCAuth();
  const storedUserKey = settings && `oidc.user:${settings.authority}:${settings.client_id}`;
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    // `events` is absent when react-oidc-context runs without a UserManager
    // (server render) — nothing to subscribe to.
    if (!events) return undefined;

    const handleExpired = () => setExpired(true);
    const handleLoaded = () => setExpired(false);

    events.addAccessTokenExpired(handleExpired);
    events.addUserLoaded(handleLoaded);

    return () => {
      events.removeAccessTokenExpired(handleExpired);
      events.removeUserLoaded(handleLoaded);
    };
  }, [events]);

  // A sign-out in one tab signs the others out: they still hold the token in memory, and would go
  // on showing guest details and saving them for offline use (#14661).
  useEffect(() => {
    if (!storedUserKey) return undefined;
    const handleStorage = ({ key }: StorageEvent) => {
      // A null key means all of storage was cleared.
      if (key !== null && key !== storedUserKey) return;
      // A sleeping tab can hear this late, after a new sign-in that must be left alone.
      if (window.localStorage.getItem(storedUserKey) === null) void removeUser();
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [storedUserKey, removeUser]);

  // oidc-client-ts tries its own renewal again only when it times out, so a network drop at that
  // moment ended a session that was still good (#14752). A retry that fails sets a new error, which
  // runs this again.
  const signedIn = Boolean(user);
  useEffect(() => {
    if (!signedIn || !isUnansweredRenewal(error)) return undefined;
    const retry = async () => {
      let signedOut = false;
      const noteSignOut = () => {
        signedOut = true;
      };
      events?.addUserUnloaded(noteSignOut);
      await signinSilent();
      events?.removeUserUnloaded(noteSignOut);
      // The library stores the renewed user even if a sign-out came in between.
      if (signedOut) await removeUser();
    };
    const timer = window.setTimeout(() => void retry(), RENEWAL_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [signedIn, error, signinSilent, events, removeUser]);

  const value = useMemo<SessionLifecycleState>(() => ({ expired }), [expired]);

  return <SessionLifecycleContext value={value}>{children}</SessionLifecycleContext>;
}

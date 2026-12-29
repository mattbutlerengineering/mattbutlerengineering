import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useAuth as useOIDCAuth } from "react-oidc-context";
import { SessionLifecycleContext } from "./session-lifecycle-context.js";
import type { SessionLifecycleState } from "./session-lifecycle-context.js";

/**
 * Follows a sign-out made in another tab, and
 * subscribes to oidc-client-ts's `accessTokenExpired` / `userLoaded` events and
 * publishes the derived `expired` flag through `SessionLifecycleContext`.
 * Mounted by `AuthProvider` inside the OIDC provider; see the context module
 * for why this signal exists.
 */
export function SessionLifecycleProvider({ children }: { readonly children: ReactNode }) {
  const { events, settings, removeUser } = useOIDCAuth();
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

  const value = useMemo<SessionLifecycleState>(() => ({ expired }), [expired]);

  return <SessionLifecycleContext value={value}>{children}</SessionLifecycleContext>;
}

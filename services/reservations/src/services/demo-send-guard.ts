import { isDemoVenueId } from "./demo-venue.js";
import { getCurrentVenueId } from "./venue-context-store.js";

/**
 * Wraps an outbound port so no `send*` call leaves the process while the venue
 * context is a demo venue (ADR-109). Anyone can start a demo session and type
 * any address or number into it, so every path that sends must go through this.
 */
export function suppressDemoSends<T extends object>(port: T): T {
  return new Proxy(port, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      const isSend = String(property).startsWith("send");
      return (...args: unknown[]) =>
        isSend && isDemoVenueId(getCurrentVenueId() ?? "")
          ? Promise.resolve({ providerMessageId: null })
          : Reflect.apply(value, target, args);
    },
  });
}

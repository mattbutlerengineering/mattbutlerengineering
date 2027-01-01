import { MINUTES_PER_DAY, type ResolvedClosure, type ResolvedService } from "./types.js";

/** A stretch of a service day in minutes past its midnight; `to` is over 1440 past the next one. */
export interface OpenWindow {
  readonly from: number;
  readonly to: number;
}

type ServiceHours = Pick<ResolvedService, "venueServiceId" | "opensAt" | "closesAt">;

interface DayClosure extends OpenWindow {
  readonly targetKind: ResolvedClosure["targetKind"];
  readonly venueServiceId?: string | undefined;
}

const overlaps = (a: OpenWindow, b: OpenWindow): boolean => a.from < b.to && b.from < a.to;

/** `windows` with every one of `closures` taken out. */
const without = (
  windows: readonly OpenWindow[],
  closures: readonly OpenWindow[]
): readonly OpenWindow[] =>
  closures.reduce(
    (left, closure) =>
      left.flatMap(({ from, to }) =>
        [
          { from, to: Math.min(to, closure.from) },
          { from: Math.max(from, closure.to), to },
        ].filter((window) => window.from < window.to)
      ),
    windows
  );

/**
 * When the venue is open on a day: its services, less what is closed. The time between two
 * services counts as open, unless closing a service made it. With `splitBetweenServices` it is
 * closed, as in the `periods` of the public weekly hours.
 */
export function openWindowsOf(
  services: readonly ServiceHours[],
  closures: readonly DayClosure[],
  { splitBetweenServices = false }: { readonly splitBetweenServices?: boolean } = {}
): readonly OpenWindow[] {
  const running = services.map((service) => {
    const span = { from: service.opensAt, to: service.closesAt };
    const closed = closures
      .filter((c) => c.targetKind === "service" && c.venueServiceId === service.venueServiceId)
      .map((c) => ({ from: Math.max(c.from, span.from), to: Math.min(c.to, span.to) }))
      .filter((c) => c.from < c.to);
    return { closed, open: without([span], closed) };
  });
  // A service closed all day is gone from `services`; its closure still marks its hours as closed.
  const known = new Set(services.map((service) => service.venueServiceId));
  const removed = closures
    .filter((c) => c.targetKind === "service" && !known.has(c.venueServiceId ?? ""))
    .map(({ from, to }) => ({ from, to }))
    // A whole-day band has no hours: the service did not run that day, or an earlier block removed it.
    .filter(({ from, to }) => from > 0 || to < MINUTES_PER_DAY);
  const serviceClosures = [...running.flatMap(({ closed }) => closed), ...removed];
  const joined = running
    .flatMap(({ open }) => open)
    .sort((a, b) => a.from - b.from)
    .reduce<readonly OpenWindow[]>((windows, next) => {
      const last = windows.at(-1);
      const gap = last && { from: last.to, to: next.from };
      const shut = (g: OpenWindow) =>
        splitBetweenServices || serviceClosures.some((c) => overlaps(c, g));
      if (!last || !gap || (gap.from < gap.to && shut(gap))) {
        return [...windows, next];
      }
      return [...windows.slice(0, -1), { from: last.from, to: Math.max(last.to, next.to) }];
    }, []);
  return without(
    joined,
    closures.filter((c) => c.targetKind === "venue")
  );
}

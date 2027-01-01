import { useCallback, useRef } from "react";
import { BOOKING_STEPS, type BookingStepName } from "@mbe/types";

interface StepCounter {
  readonly publicVenue: {
    countBookingStep(slug: string, step: BookingStepName): Promise<void>;
  };
}

/**
 * Counts each step of the booking page once per visit to the page (ADR-103), so the venue can
 * see where guests stop. Sends the step's name only. A count that fails is dropped: it must
 * never get in the way of a booking.
 */
export function useBookingStepCounts(api: StepCounter, slug: string | undefined) {
  const counted = useRef(new Set<string>());
  return useCallback(
    (reached: string) => {
      const step = BOOKING_STEPS.find((name) => name === reached);
      if (!slug || !step || counted.current.has(step)) return;
      counted.current.add(step);
      api.publicVenue.countBookingStep(slug, step).catch(() => undefined);
    },
    [api, slug]
  );
}

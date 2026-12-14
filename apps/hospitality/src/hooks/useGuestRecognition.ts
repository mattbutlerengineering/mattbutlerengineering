import { useState, useRef, useCallback, useEffect } from "react";
import type { BookingWidgetApiClient } from "../components/booking-widget/PaymentStep.js";

export interface GuestRecognitionResult {
  firstName: string | null;
  visitCount: number;
  hasPreferences: boolean;
}

export interface UseGuestRecognitionParams {
  venueSlug: string | undefined;
  api: BookingWidgetApiClient;
}

export interface UseGuestRecognitionReturn {
  result: GuestRecognitionResult | null;
  isLoading: boolean;
  error: Error | null;
  recognize: (email: string) => void;
}

const DEBOUNCE_MS = 300;

export function useGuestRecognition({
  venueSlug,
  api,
}: UseGuestRecognitionParams): UseGuestRecognitionReturn {
  const [result, setResult] = useState<GuestRecognitionResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped on every recognize() call; a request only commits its result if
  // it is still the latest one by the time it resolves, so a slow response
  // for an email the guest has since corrected can't overwrite a faster,
  // newer response (#out-of-order race).
  const requestIdRef = useRef(0);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const recognize = useCallback(
    (email: string) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }

      if (!email || !venueSlug) {
        return;
      }

      const requestId = ++requestIdRef.current;

      timerRef.current = setTimeout(() => {
        void (async () => {
          setIsLoading(true);
          setResult(null);
          setError(null);

          try {
            const recognition = await api.publicVenue.recognizeGuest(venueSlug, email);
            if (requestIdRef.current !== requestId) return;

            if (recognition.recognized) {
              setResult({
                firstName: recognition.firstName,
                visitCount: recognition.visitCount,
                hasPreferences: recognition.hasPreferences,
              });
            } else {
              setResult(null);
            }
          } catch (err) {
            if (requestIdRef.current !== requestId) return;
            setError(err instanceof Error ? err : new Error("Recognition failed"));
            setResult(null);
          } finally {
            if (requestIdRef.current === requestId) {
              setIsLoading(false);
            }
          }
        })();
      }, DEBOUNCE_MS);
    },
    [venueSlug, api]
  );

  return { result, isLoading, error, recognize };
}

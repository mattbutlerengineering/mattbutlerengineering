import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiClientError } from "@mbe/api-client";

interface QueryProviderProps {
  readonly children: ReactNode;
}

const MAX_RETRIES = 3;

/** A refusal (4xx) stays a refusal, so asking again only delays telling the person. */
function shouldRetry(failureCount: number, error: Error): boolean {
  const refused =
    error instanceof ApiClientError && error.statusCode >= 400 && error.statusCode < 500;
  return !refused && failureCount < MAX_RETRIES;
}

function createQueryClient(): QueryClient {
  // E2E test harness sets window.__e2eNoRetry = true via addInitScript so that
  // react-query error states appear immediately (within the 5s assertion window)
  // instead of after the default 3x exponential backoff (~7s). Production always
  // uses shouldRetry.
  const e2eNoRetry =
    typeof window !== "undefined" &&
    (window as unknown as { __e2eNoRetry?: boolean }).__e2eNoRetry === true;

  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // 3 more attempts with exponential backoff: ~1s, ~2s, ~4s
        retry: e2eNoRetry ? 0 : shouldRetry,
        retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30_000),
        refetchOnWindowFocus: false,
      },
      // The default holds a save made offline and sends it whenever the connection returns, when
      // the person may long since have done something else. It must fail in front of them (#14694).
      mutations: { networkMode: "always" },
    },
  });
}

export function QueryProvider({ children }: QueryProviderProps) {
  const [queryClient] = useState(createQueryClient);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

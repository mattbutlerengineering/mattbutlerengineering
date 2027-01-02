import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, Link } from "react-router";
import {
  Text,
  Button,
  Card,
  Badge,
  Skeleton,
  SkeletonGroup,
  EmptyState,
  ThemeToggle,
  Divider,
} from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import { useTheme } from "../contexts/ThemeContext.js";
import { useApi } from "../hooks/useApi.js";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard.js";
import type { StoredSpec } from "../types.js";
import { decodeSpec } from "../lib/spec.js";
import { specPath } from "../lib/spec-path.js";
import { SpecProvider, SpecRenderer } from "../components/SpecRenderer.js";
import styles from "./SharedSpecPage.module.css";

type LoadState = "loading" | "error" | "success";

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  // Calendar days in the viewer's zone, not 24-hour periods; rounded for 23h/25h DST days.
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);

  if (diffDays < 0) {
    if (date.getTime() - now.getTime() < 86_400_000) return "Today";
    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Inline sparkle SVG for the "Generated with AI" badge. */
function SparkleIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 1v3M8 12v3M1 8h3M12 8h3M3.05 3.05l2.12 2.12M10.83 10.83l2.12 2.12M12.95 3.05l-2.12 2.12M5.17 10.83l-2.12 2.12" />
    </svg>
  );
}

/** Inline link/chain SVG for the copy-link button. */
function LinkIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6.5 9.5a3.5 3.5 0 0 0 5 0l2-2a3.5 3.5 0 0 0-5-5l-1 1" />
      <path d="M9.5 6.5a3.5 3.5 0 0 0-5 0l-2 2a3.5 3.5 0 0 0 5 5l1-1" />
    </svg>
  );
}

/**
 * Read-only permalink page for a shared spec.
 * Fetches the spec by ID from the public endpoint (no auth required).
 * Route: /gen/s/:id
 */
interface FetchResult {
  id: string;
  state: "success" | "error";
  spec: StoredSpec | null;
  error: string | null;
}

export function SharedSpecPage() {
  const { id } = useParams<{ id: string }>();
  const { theme, toggleTheme } = useTheme();
  const [fetchResult, setFetchResult] = useState<FetchResult | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyFailedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { copied, copy } = useCopyToClipboard();

  const loadState: LoadState = !id
    ? "error"
    : fetchResult?.id === id
      ? fetchResult.state
      : "loading";
  const storedSpec: StoredSpec | null = id && fetchResult?.id === id ? fetchResult.spec : null;
  const errorMessage: string | null = !id
    ? "No spec ID provided."
    : fetchResult?.id === id
      ? fetchResult.error
      : null;

  // Route is public (no auth gate — see App.tsx), but the shared seam hook is
  // reused regardless: the backend route is permissive about an optional token.
  const client = useApi();

  useEffect(() => {
    if (!id) return;

    const specId = id;
    const controller = new AbortController();

    async function fetchSpec() {
      try {
        const json = await client.request<{ data: StoredSpec }>(specPath(specId), {
          method: "GET",
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        setFetchResult({ id: specId, state: "success", spec: json.data, error: null });
      } catch (err) {
        if (controller.signal.aborted) return;

        if (err instanceof ApiClientError && err.category === "notFound") {
          setFetchResult({ id: specId, state: "error", spec: null, error: "Spec not found." });
          return;
        }

        const message = err instanceof Error ? err.message : "Unexpected error loading spec.";
        setFetchResult({ id: specId, state: "error", spec: null, error: message });
      }
    }

    void fetchSpec();

    return () => {
      controller.abort();
    };
  }, [id, client]);

  useEffect(() => {
    return () => {
      if (copyFailedTimerRef.current) clearTimeout(copyFailedTimerRef.current);
    };
  }, []);

  const handleCopyLink = useCallback(async () => {
    const succeeded = await copy(window.location.href);
    if (!succeeded) {
      if (copyFailedTimerRef.current) clearTimeout(copyFailedTimerRef.current);
      setCopyFailed(true);
      copyFailedTimerRef.current = setTimeout(() => {
        copyFailedTimerRef.current = null;
        setCopyFailed(false);
      }, 2000);
    }
  }, [copy]);

  function copyButtonLabel() {
    if (copyFailed) return "Copy failed";
    if (copied) return "Copied!";
    return "Copy Link";
  }

  const decodedSpec = storedSpec ? decodeSpec(storedSpec.spec) : null;

  return (
    <div className={styles.page}>
      {/* ── Top bar ── */}
      <nav className={styles.topBar}>
        <Link to="/" className={styles.logoLink}>
          <Text variant="body" color="primary" className={styles.logoText}>
            Gen
          </Text>
        </Link>
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
      </nav>

      {/* ── Loading state ── */}
      {loadState === "loading" && (
        <div className={styles.container}>
          <div className={styles.content}>
            <SkeletonGroup className={styles.skeletonGroup}>
              <Skeleton variant="heading" width="50%" />
              <div className={styles.skeletonMeta}>
                <Skeleton variant="text" width="120px" />
                <Skeleton variant="text" width="140px" />
              </div>
              <Skeleton variant="card" width="100%" height={480} />
            </SkeletonGroup>
          </div>
        </div>
      )}

      {/* ── Error state ── */}
      {(loadState === "error" || (loadState !== "loading" && !storedSpec)) && (
        <div className={styles.container}>
          <div className={styles.center}>
            <EmptyState
              illustration="gen-spec"
              variant="elevated"
              heading="Spec not found"
              description={errorMessage ?? "This shared spec could not be loaded."}
              action={
                <Link to="/">
                  <Button variant="primary">Back to Gen Playground</Button>
                </Link>
              }
            />
          </div>
        </div>
      )}

      {/* ── Success state ── */}
      {loadState === "success" && storedSpec && (
        <div className={styles.container}>
          <div className={styles.content}>
            {/* ── Header ── */}
            <header className={styles.header}>
              <Text as="h1" variant="display" color="primary" className={styles.prompt}>
                {storedSpec.prompt}
              </Text>

              <div className={styles.metaRow}>
                <div className={styles.metaLeft}>
                  <Text variant="caption" color="secondary">
                    {formatDate(storedSpec.createdAt)}
                  </Text>
                  <Badge variant="accent" size="sm">
                    <Text className={styles.badgeContent}>
                      <SparkleIcon />
                      Generated with AI
                    </Text>
                  </Badge>
                </div>

                <div className={styles.actions}>
                  <Button variant="ghost" size="sm" onClick={() => void handleCopyLink()}>
                    <Text className={styles.buttonContent}>
                      <LinkIcon />
                      {copyButtonLabel()}
                    </Text>
                  </Button>
                  <Link to={`/?spec=${encodeURIComponent(storedSpec.id)}`}>
                    <Button variant="secondary" size="sm">
                      Open in Playground
                    </Button>
                  </Link>
                </div>
              </div>
            </header>

            <Divider spacing="compact" />

            {/* ── Preview ── */}
            <main className={styles.previewWrapper}>
              <Card variant="elevated" className={styles.previewCard}>
                {decodedSpec ? (
                  <SpecProvider>
                    <SpecRenderer spec={decodedSpec} />
                  </SpecProvider>
                ) : (
                  <Text variant="body" color="secondary" role="alert">
                    This shared spec can&apos;t be displayed — it was saved in an older or invalid
                    format.
                  </Text>
                )}
              </Card>
            </main>

            <Divider spacing="compact" />

            {/* ── Footer ── */}
            <footer className={styles.footer}>
              <Text variant="caption" color="tertiary">
                Made with{" "}
                <Link to="/" className={styles.footerLink}>
                  Gen Playground
                </Link>
              </Text>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}

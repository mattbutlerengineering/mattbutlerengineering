import { Component, useEffect, useRef } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { Heading, type HeadingLevel } from "../Heading/Heading";
import styles from "./ErrorBoundary.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/**
 * @keyboard Enter / Space - Reloads, or resets in place when `onReset` is set, on the fallback's button
 * @keyboard focus - Moves to the default fallback container on render error
 */
export interface ErrorBoundaryProps {
  /** Content to render when no error has occurred. */
  readonly children: ReactNode;
  /** Optional custom fallback UI. When omitted, a default "Something went wrong" message is shown. */
  readonly fallback?: ReactNode;
  /** Optional callback invoked when an error is caught. Use to report errors to external services. */
  readonly onError?: (error: Error, errorInfo: ErrorInfo) => void;
  /** Optional callback to reset the boundary in place instead of reloading the page. When provided, the fallback button shows "Try again", clears the error state, and calls `onReset`. */
  readonly onReset?: () => void;
  /** Semantic heading level for the default fallback title. @default 1 */
  readonly headingLevel?: HeadingLevel;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
}

/* ── Default fallback ───────────────────────── */
// A function component so the class boundary can read the locale from context.
function ErrorFallback({
  headingLevel,
  canReset,
  onAction,
}: {
  readonly headingLevel: HeadingLevel;
  readonly canReset: boolean;
  readonly onAction: () => void;
}) {
  const { messages } = useRialtoLocale();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  return (
    <div ref={containerRef} tabIndex={-1} className={styles.container} role="alert">
      <Heading level={headingLevel} size={3} className={styles.heading}>
        {messages.errorTitle}
      </Heading>
      <p className={styles.message}>{messages.errorMessage}</p>
      <button type="button" className={styles.button} onClick={onAction}>
        {canReset ? messages.tryAgain : messages.refreshPage}
      </button>
    </div>
  );
}

/**
 * Catches unhandled React render errors and displays a user-friendly fallback
 * instead of crashing the entire app to a blank screen.
 *
 * Must be a class component — React does not support error boundaries as
 * function components (as of React 19).
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(_error: Error): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[ErrorBoundary] Uncaught error:", error, info);
    this.props.onError?.(error, info);
  }

  private handleAction = (): void => {
    if (this.props.onReset) {
      this.setState({ hasError: false });
      this.props.onReset();
    } else {
      window.location.reload();
    }
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.fallback !== undefined) {
        return this.props.fallback;
      }

      return (
        <ErrorFallback
          headingLevel={this.props.headingLevel ?? 1}
          canReset={Boolean(this.props.onReset)}
          onAction={this.handleAction}
        />
      );
    }

    return this.props.children;
  }
}

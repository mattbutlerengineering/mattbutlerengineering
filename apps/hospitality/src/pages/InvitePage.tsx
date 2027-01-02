import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, EmptyState, Input, Stack, Text } from "@mattbutlerengineering/rialto";
import { ApiClientError, type InviteData, type InviteRsvp } from "@mbe/api-client";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { savedReplyFor, saveReply } from "../lib/invite-replies.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { PageHeader } from "../components/PageHeader.js";
import { WidgetLocaleScope, WidgetLocalePicker } from "../components/booking-widget/index.js";
import { formatLocalTime, formatLongDateWithYear } from "../utils/format.js";
import { VenueLocation } from "../components/manage-reservation/VenueLocation.js";
import { buildReservationIcs, downloadIcsFile } from "../utils/ics.js";
import { ErrorPage } from "../components/error-page/ErrorPage.js";
import { isBusyError } from "../components/error-page/is-busy-error.js";
import styles from "./InvitePage.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

/** Used when an older API does not say how long the table is booked. */
const ASSUMED_DURATION_MINUTES = 120;

class InviteLoadError extends Error {
  constructor(public readonly type: "ended" | "notFound" | "busy" | "error") {
    super(type);
    this.name = "InviteLoadError";
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * The invite view has venue-local wall-clock date and time but no timezone, so the file
 * carries a floating local time (no TZID): the device shows the same wall time the card does.
 */
function buildInviteIcs(invite: InviteData, t: TFunction): string {
  const start = new Date(`${invite.date}T${invite.time}:00Z`);
  const minutes = invite.durationMinutes ?? ASSUMED_DURATION_MINUTES;
  const end = new Date(start.getTime() + minutes * 60_000);
  const ics = buildReservationIcs(
    {
      id: `invite-${invite.venue.slug}-${invite.date}T${invite.time}`,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      partySize: invite.partySize,
    },
    { name: invite.venue.name, ianaTimezone: "UTC", address: invite.venue.address },
    t
  );
  return ics.replace(/;TZID=UTC:/g, ":");
}

function EndedState({
  heading,
  description,
  action,
}: {
  heading: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <main>
      <Stack align="center" justify="center" style={{ minHeight: "100vh", padding: "2rem" }}>
        <EmptyState
          illustration="invite"
          variant="elevated"
          headingLevel={1}
          heading={heading}
          description={description}
          action={action}
        />
      </Stack>
    </main>
  );
}

function isLinkOver(error: unknown): boolean {
  return error instanceof InviteLoadError && (error.type === "ended" || error.type === "notFound");
}

/** Login-free party invitation at /i/:token. Never grants manage or cancel rights. */
export function InvitePage() {
  return (
    <WidgetLocaleScope>
      <InvitePageContent />
    </WidgetLocaleScope>
  );
}

function InvitePageContent() {
  const { t, i18n } = useTranslation();
  const { token = "" } = useParams();
  const [searchParams] = useSearchParams();
  // Kept for later attribution (a guest who books after an invite); nothing consumes it yet.
  const ref = searchParams.get("ref") ?? "";
  const api = usePublicApiClient({ baseUrl: API_BASE, maxRetries: 3 });
  const queryClient = useQueryClient();
  const queryKey = ["invite", token];
  const [firstName, setFirstName] = useState("");
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [reveal] = useState(() => (prefersReducedMotion() ? "static" : "animated"));
  const submittingRef = useRef(false);
  const [prevToken, setPrevToken] = useState(token);
  if (token !== prevToken) {
    setPrevToken(token);
    setFirstName("");
    setMessage(null);
  }

  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: async (): Promise<InviteData> => {
      try {
        return await api.reservations.getInvite(token);
      } catch (err) {
        if (err instanceof ApiClientError) {
          if (isBusyError(err)) throw new InviteLoadError("busy");
          if (err.statusCode === 410) throw new InviteLoadError("ended");
          // Any other client error (404, etc.) means the token itself is bad; a server
          // error or network failure (caught below) is transient, not a dead link.
          if (err.statusCode < 500) throw new InviteLoadError("notFound");
        }
        throw new InviteLoadError("error");
      }
    },
    // A link the server calls over stays over: a later read that fails in passing would hide that.
    enabled: (query) => token !== "" && !isLinkOver(query.state.error),
    retry: false,
    // Phones keep this page open for days, while the booking may move or be cancelled.
    refetchOnWindowFocus: true,
  });

  const venueSlug = data?.venue.slug;
  // Optional extra: a failed menus request just means no menu link.
  const { data: menus } = useQuery({
    queryKey: ["publicMenus", venueSlug],
    queryFn: () => api.menus.listPublic(venueSlug as string),
    enabled: venueSlug !== undefined,
    retry: false,
  });

  const rsvp = useMutation({
    mutationFn: (reply: InviteRsvp) => {
      const replyId = data && savedReplyFor({ token, ...data }, reply.firstName)?.replyId;
      return api.reservations.rsvpInvite(token, replyId ? { ...reply, replyId } : reply);
    },
    onSuccess: ({ replyId }, reply) => {
      const before = data && savedReplyFor({ token, ...data }, reply.firstName);
      const changed = before !== undefined && before.replyId === replyId;
      queryClient.setQueryData<InviteData>(queryKey, (prev) => {
        if (!prev) return prev;
        const at = changed
          ? prev.rsvps.findIndex(
              (r) => r.firstName === before.firstName && r.status === before.status
            )
          : -1;
        const rsvps =
          at < 0 ? [...prev.rsvps, reply] : prev.rsvps.map((r, i) => (i === at ? reply : r));
        return { ...prev, rsvps };
      });
      if (data && replyId) saveReply({ token, ...data }, reply, replyId);
      setFirstName("");
      setMessage({ kind: "success", text: t("invite.replied", { name: reply.firstName }) });
    },
    onError: (err) => {
      const status = err instanceof ApiClientError ? err.statusCode : 0;
      if (status === 410 || status === 404) {
        // Refetches so a page reload (or the guest trying again) lands on the
        // ended/not-found state — but TanStack Query keeps the last-good
        // `data` across a failed background refetch, so that alone leaves
        // the form up with no sign the reply failed. Tell the guest.
        void queryClient.invalidateQueries({ queryKey });
        setMessage({ kind: "error", text: t("invite.gone") });
        return;
      }
      const refusals: Record<number, string> = {
        400: t("invite.nameRefused"),
        409: t("invite.full"),
      };
      setMessage({ kind: "error", text: refusals[status] ?? t("invite.error") });
    },
    onSettled: () => {
      submittingRef.current = false;
    },
  });

  useDocumentTitle(
    data ? t("invite.venueDocumentTitle", { venue: data.venue.name }) : t("invite.documentTitle")
  );

  const submit = (status: InviteRsvp["status"]) => {
    if (submittingRef.current) return;
    const name = firstName.trim();
    if (!name) {
      setMessage({ kind: "error", text: t("invite.firstNameRequired") });
      return;
    }
    submittingRef.current = true;
    setMessage(null);
    rsvp.mutate({ firstName: name, status });
  };

  if (isLoading || (token !== "" && !data && !error)) {
    return (
      <main data-ref={ref || undefined}>
        <div role="status">
          <PageHeader title={t("invite.loading")} />
        </div>
      </main>
    );
  }

  const kind = error instanceof InviteLoadError ? error.type : "error";
  // A failed reread keeps the invitation, unless it says the booking is over.
  if (!data || kind === "ended") {
    if (kind === "busy") {
      return (
        <main>
          <ErrorPage
            kind="busy"
            action={<Button onClick={() => void refetch()}>{t("errorPage.busy.action")}</Button>}
          />
        </main>
      );
    }
    if (kind === "error") {
      return (
        <EndedState
          heading={t("invite.errorHeading")}
          description={t("invite.errorDescription")}
          action={<Button onClick={() => void refetch()}>{t("errorBanner.retry")}</Button>}
        />
      );
    }
    const ended = kind === "ended";
    return (
      <EndedState
        heading={ended ? t("invite.endedHeading") : t("invite.notFoundHeading")}
        description={ended ? t("invite.endedDescription") : t("invite.notFoundDescription")}
      />
    );
  }

  const { address } = data.venue;

  return (
    <main className={styles.page} data-ref={ref || undefined}>
      <Stack gap="lg" className={styles.column}>
        <Stack direction="row" justify="end">
          <WidgetLocalePicker />
        </Stack>

        <PageHeader title={t("invite.heading")} />

        <Card
          className={styles.card}
          data-testid="invite-card"
          data-reveal={reveal}
          role="group"
          aria-label={t("invite.cardLabel", { venue: data.venue.name })}
        >
          <Stack gap="sm" className={styles.cardInset}>
            <Text as="p" variant="display">
              {data.venue.name}
            </Text>
            <Text variant="body">{formatLongDateWithYear(data.date, i18n.language)}</Text>
            <Text variant="body">{formatLocalTime(data.time, i18n.language)}</Text>
            <Text variant="body" color="secondary">
              {t("bookingWidget.guests", { count: data.partySize })}
            </Text>
            {address && <VenueLocation venueName={data.venue.name} address={address} />}
          </Stack>
        </Card>

        <Card>
          <Stack gap="md" className={styles.cardInset}>
            <Text as="h2" variant="label">
              {t("invite.rsvpTitle")}
            </Text>
            {data.rsvps.length === 0 ? (
              <EmptyState
                illustration="invite"
                size="sm"
                heading={t("invite.noReplies")}
                description={t("invite.rsvpTitle")}
              />
            ) : (
              <ul className={styles.rsvpList}>
                {data.rsvps.map((r, i) => (
                  <li key={`${r.firstName}-${i}`} className={styles.rsvpRow}>
                    <Text variant="body" dir="auto">
                      {r.firstName}
                    </Text>
                    <Text variant="caption" color="secondary">
                      {r.status === "IN" ? t("invite.statusIn") : t("invite.statusOut")}
                    </Text>
                  </li>
                ))}
              </ul>
            )}

            <Input
              label={t("invite.firstNameLabel")}
              placeholder={t("invite.firstNamePlaceholder")}
              value={firstName}
              maxLength={40}
              autoComplete="given-name"
              onChange={(e) => setFirstName(e.target.value)}
            />
            {message && (
              <Alert
                variant={message.kind === "error" ? "error" : "success"}
                title={t(
                  message.kind === "error"
                    ? "alertTitle.inviteNotReplied"
                    : "alertTitle.inviteReplied"
                )}
              >
                {message.text}
              </Alert>
            )}
            <div className={styles.actions}>
              <Button variant="primary" onClick={() => submit("IN")} disabled={rsvp.isPending}>
                {t("invite.imIn")}
              </Button>
              <Button variant="secondary" onClick={() => submit("OUT")} disabled={rsvp.isPending}>
                {t("invite.cantMakeIt")}
              </Button>
            </div>
          </Stack>
        </Card>

        <Card>
          <Stack gap="md" className={styles.cardInset}>
            <Text as="h2" variant="label">
              {t("bookingWidget.calendar.title")}
            </Text>
            <Button
              variant="secondary"
              onClick={() =>
                downloadIcsFile(buildInviteIcs(data, t), `invitation-${data.venue.slug}.ics`)
              }
            >
              {t("bookingWidget.calendar.appleOrOther")}
            </Button>
          </Stack>
        </Card>

        <nav className={styles.next} aria-label={data.venue.name}>
          {menus && menus.length > 0 && (
            <Link className={styles.nextLink} to={`/menu/${data.venue.slug}`}>
              {t("publicMenu.viewMenu")}
            </Link>
          )}
          <Link className={styles.nextLink} to={`/book/${data.venue.slug}`}>
            {t("invite.bookOwn")}
          </Link>
        </nav>
      </Stack>
    </main>
  );
}

import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  TextArea,
} from "@mattbutlerengineering/rialto";
import { GUEST_FEEDBACK_COMMENT_MAX } from "@mbe/types";
import {
  ApiClientError,
  type GuestFeedbackContext,
  type GuestFeedbackSubmit,
} from "@mbe/api-client";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { PageHeader } from "../components/PageHeader.js";
import { WidgetLocalePicker, WidgetLocaleScope } from "../components/booking-widget/index.js";
import { ErrorPage } from "../components/error-page/ErrorPage.js";
import { isBusyError } from "../components/error-page/is-busy-error.js";
import { formatLongDateWithYear } from "../utils/format.js";
import styles from "./PublicFeedbackPage.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

const RATINGS = [1, 2, 3, 4, 5] as const;
type Rating = (typeof RATINGS)[number];

const FEEDBACK_TAGS = ["food", "service", "ambiance", "drinks", "pacing", "value"] as const;
type FeedbackTag = (typeof FEEDBACK_TAGS)[number];

type SubmittedOutcome = "promoter" | "recovery" | "already_submitted";

class FeedbackLoadError extends Error {
  constructor(public readonly type: "expired" | "invalid" | "busy" | "error") {
    super(type);
    this.name = "FeedbackLoadError";
  }
}

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 2.5l2.92 5.91 6.53.95-4.73 4.6 1.12 6.5L12 17.38 6.16 20.46l1.12-6.5-4.73-4.6 6.53-.95L12 2.5z" />
    </svg>
  );
}

function StatePage({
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
      <Stack align="center" justify="center" className={styles.stateWrapper}>
        <EmptyState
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

/** Unauthenticated post-visit guest feedback page at /feedback/:token (#13684). */
export function PublicFeedbackPage() {
  return (
    <WidgetLocaleScope>
      <PublicFeedbackPageContent />
    </WidgetLocaleScope>
  );
}

function PublicFeedbackPageContent() {
  const { t, i18n } = useTranslation();
  const { token = "" } = useParams();
  const api = usePublicApiClient({ baseUrl: API_BASE, maxRetries: 2 });
  const queryClient = useQueryClient();
  const { focusAfter } = useFocusAfter();
  const queryKey = ["publicFeedback", token];
  const ratingLabelId = useId();
  const tagsLabelId = useId();
  const radioRef = useRef<Array<HTMLButtonElement | null>>([]);
  const submittingRef = useRef(false);

  const [rating, setRating] = useState<Rating | null>(null);
  const [selectedTags, setSelectedTags] = useState<FeedbackTag[]>([]);
  const [comment, setComment] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedOutcome, setSubmittedOutcome] = useState<SubmittedOutcome | null>(null);
  const [prevToken, setPrevToken] = useState(token);
  if (token !== prevToken) {
    setPrevToken(token);
    setRating(null);
    setSelectedTags([]);
    setComment("");
    setSubmitError(null);
    setSubmittedOutcome(null);
  }

  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: async (): Promise<GuestFeedbackContext> => {
      try {
        return await api.reservations.getPublicFeedback(token);
      } catch (err) {
        if (err instanceof ApiClientError) {
          if (isBusyError(err)) throw new FeedbackLoadError("busy");
          if (err.statusCode === 401) {
            throw new FeedbackLoadError(
              err.problemDetails.title === "Link Expired" ? "expired" : "invalid"
            );
          }
          if (err.statusCode < 500) throw new FeedbackLoadError("invalid");
        }
        throw new FeedbackLoadError("error");
      }
    },
    enabled: token !== "",
    retry: false,
  });

  const submitMutation = useMutation({
    mutationFn: (payload: GuestFeedbackSubmit) =>
      api.reservations.submitPublicFeedback(token, payload),
    onSuccess: (_result, payload) => {
      queryClient.setQueryData<GuestFeedbackContext>(queryKey, (prev) =>
        prev ? { ...prev, submitted: true } : prev
      );
      setSubmitError(null);
      setSubmittedOutcome(payload.rating >= 4 ? "promoter" : "recovery");
      focusAfter({ kind: "pageHeading" });
    },
    onError: (err) => {
      const status = err instanceof ApiClientError ? err.statusCode : 0;
      if (status === 409) {
        queryClient.setQueryData<GuestFeedbackContext>(queryKey, (prev) =>
          prev ? { ...prev, submitted: true } : prev
        );
        setSubmitError(null);
        setSubmittedOutcome("already_submitted");
        focusAfter({ kind: "pageHeading" });
        return;
      }
      if (status === 401 || status === 404) {
        void queryClient.invalidateQueries({ queryKey });
        setSubmitError(t("publicFeedback.submitExpired"));
        return;
      }
      setSubmitError(t("publicFeedback.submitError"));
    },
    onSettled: () => {
      submittingRef.current = false;
    },
  });

  useDocumentTitle(
    data
      ? t("publicFeedback.venueDocumentTitle", { venue: data.venueName })
      : t("publicFeedback.documentTitle")
  );

  const selectRating = (value: Rating, moveFocus = false) => {
    setRating(value);
    setSubmitError(null);
    if (moveFocus) {
      radioRef.current[value - 1]?.focus();
    }
  };

  const handleRatingKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: Rating) => {
    let next: Rating | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = (current === 5 ? 1 : current + 1) as Rating;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = (current === 1 ? 5 : current - 1) as Rating;
    } else if (event.key === "Home") {
      next = 1;
    } else if (event.key === "End") {
      next = 5;
    }
    if (next !== null) {
      event.preventDefault();
      selectRating(next, true);
    }
  };

  const toggleTag = (tag: FeedbackTag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    if (rating === null) {
      setSubmitError(t("publicFeedback.ratingRequired"));
      radioRef.current[0]?.focus();
      return;
    }
    if (comment.length > GUEST_FEEDBACK_COMMENT_MAX) {
      setSubmitError(t("publicFeedback.commentTooLong", { max: GUEST_FEEDBACK_COMMENT_MAX }));
      return;
    }
    const trimmed = comment.trim();
    submittingRef.current = true;
    setSubmitError(null);
    submitMutation.mutate({
      rating,
      ...(selectedTags.length > 0 ? { tags: selectedTags } : {}),
      ...(trimmed ? { comment: trimmed } : {}),
    });
  };

  if (!token) {
    return (
      <StatePage
        heading={t("publicFeedback.invalidHeading")}
        description={t("publicFeedback.invalidDescription")}
      />
    );
  }

  if (isLoading || (!data && !error)) {
    return (
      <main className={styles.page}>
        <Stack gap="lg" className={styles.column}>
          <PageHeader title={t("publicFeedback.loading")} />
          <SkeletonGroup>
            <Skeleton variant="card" height={220} width="100%" />
          </SkeletonGroup>
        </Stack>
      </main>
    );
  }

  if (!data) {
    const kind = error instanceof FeedbackLoadError ? error.type : "error";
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
        <StatePage
          heading={t("publicFeedback.errorHeading")}
          description={t("publicFeedback.errorDescription")}
          action={<Button onClick={() => void refetch()}>{t("errorBanner.retry")}</Button>}
        />
      );
    }
    const expired = kind === "expired";
    return (
      <StatePage
        heading={t(expired ? "publicFeedback.expiredHeading" : "publicFeedback.invalidHeading")}
        description={t(
          expired ? "publicFeedback.expiredDescription" : "publicFeedback.invalidDescription"
        )}
      />
    );
  }

  const visitDateLabel = t("publicFeedback.visitDate", {
    date: formatLongDateWithYear(data.visitDate, i18n.language),
  });
  const bookAgainTo = `/book/${encodeURIComponent(data.venueSlug)}?source=post_visit`;
  const effectiveOutcome: SubmittedOutcome | null =
    submittedOutcome ?? (data.submitted ? "already_submitted" : null);
  const isPrivateNote = rating !== null && rating <= 3;

  return (
    <main className={styles.page}>
      <Stack gap="lg" className={styles.column}>
        <Stack direction="row" justify="end">
          <WidgetLocalePicker />
        </Stack>

        <PageHeader title={data.venueName} description={visitDateLabel} />

        {effectiveOutcome === "already_submitted" ? (
          <Card>
            <Stack
              gap="md"
              role="status"
              className={styles.cardInset}
              data-testid="feedback-already-submitted"
            >
              <Text as="h2" variant="label">
                {t("publicFeedback.alreadySubmittedHeading")}
              </Text>
              <Text variant="body" color="secondary">
                {t("publicFeedback.alreadySubmittedDescription", { venue: data.venueName })}
              </Text>
              <Link
                className={styles.primaryLink}
                to={bookAgainTo}
                aria-label={t("publicFeedback.bookAgainAtVenue", { venue: data.venueName })}
              >
                {t("publicFeedback.bookAgain")}
              </Link>
            </Stack>
          </Card>
        ) : effectiveOutcome === "promoter" ? (
          <Stack gap="md">
            <Card>
              <Stack
                gap="md"
                role="status"
                className={styles.cardInset}
                data-testid="feedback-thank-you-promoter"
              >
                <Text as="h2" variant="label">
                  {t("publicFeedback.promoter.heading")}
                </Text>
                <Text variant="body" color="secondary">
                  {t("publicFeedback.promoter.description", { venue: data.venueName })}
                </Text>
                <Link
                  className={styles.primaryLink}
                  to={bookAgainTo}
                  aria-label={t("publicFeedback.bookAgainAtVenue", { venue: data.venueName })}
                >
                  {t("publicFeedback.bookAgain")}
                </Link>
              </Stack>
            </Card>
            <Card>
              <Stack gap="xs" className={styles.cardInset} data-testid="regulars-club-prompt">
                <Text as="h2" variant="label">
                  {t("publicFeedback.regularsClub.heading")}
                </Text>
                <Text variant="body" color="secondary">
                  {t("publicFeedback.regularsClub.description", { venue: data.venueName })}
                </Text>
              </Stack>
            </Card>
          </Stack>
        ) : effectiveOutcome === "recovery" ? (
          <Card>
            <Stack
              gap="sm"
              role="status"
              className={styles.cardInset}
              data-testid="feedback-thank-you-private"
            >
              <Text as="h2" variant="label">
                {t("publicFeedback.recovery.heading")}
              </Text>
              <Text variant="body" color="secondary">
                {t("publicFeedback.recovery.description", { venue: data.venueName })}
              </Text>
            </Stack>
          </Card>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <Card>
              <Stack gap="lg" className={styles.cardInset}>
                <Stack gap="sm">
                  <Text as="h2" id={ratingLabelId} variant="label">
                    {t("publicFeedback.ratingLabel")}
                  </Text>
                  <div
                    role="radiogroup"
                    aria-labelledby={ratingLabelId}
                    aria-required="true"
                    className={styles.ratingGroup}
                  >
                    {RATINGS.map((value) => {
                      const label = t(`publicFeedback.ratingLabels.${value}`);
                      const isChecked = rating === value;
                      const isSelected = rating !== null && value <= rating;
                      return (
                        <Button
                          key={value}
                          ref={(el) => {
                            radioRef.current[value - 1] = el;
                          }}
                          type="button"
                          role="radio"
                          aria-checked={isChecked}
                          tabIndex={(rating ?? 1) === value ? 0 : -1}
                          aria-label={t("publicFeedback.ratingOptionLabel", {
                            count: value,
                            label,
                          })}
                          data-selected={isSelected ? "true" : "false"}
                          className={styles.ratingButton}
                          onClick={() => selectRating(value)}
                          onKeyDown={(e) => handleRatingKeyDown(e, value)}
                        >
                          <StarIcon filled={isSelected} />
                          <Text
                            as="span"
                            variant="detail"
                            color={isChecked ? "on-accent" : "primary"}
                          >
                            {value}
                          </Text>
                        </Button>
                      );
                    })}
                  </div>
                  {rating !== null && (
                    <Text variant="caption" color="secondary" role="status">
                      {t("publicFeedback.ratingSelected", {
                        rating,
                        label: t(`publicFeedback.ratingLabels.${rating}`),
                      })}
                    </Text>
                  )}
                </Stack>

                <Stack gap="xs">
                  <Text as="h2" id={tagsLabelId} variant="label">
                    {t("publicFeedback.tagsLabel")}
                  </Text>
                  <Text variant="caption" color="secondary">
                    {t("publicFeedback.tagsHint")}
                  </Text>
                  <div role="group" aria-labelledby={tagsLabelId} className={styles.tagList}>
                    {FEEDBACK_TAGS.map((tag) => (
                      <Button
                        key={tag}
                        type="button"
                        aria-pressed={selectedTags.includes(tag)}
                        className={styles.tagButton}
                        onClick={() => toggleTag(tag)}
                      >
                        {t(`publicFeedback.tags.${tag}`)}
                      </Button>
                    ))}
                  </div>
                </Stack>

                <TextArea
                  label={t(
                    isPrivateNote
                      ? "publicFeedback.commentLabelPrivate"
                      : "publicFeedback.commentLabel"
                  )}
                  placeholder={t(
                    isPrivateNote
                      ? "publicFeedback.commentPlaceholderPrivate"
                      : "publicFeedback.commentPlaceholder"
                  )}
                  showOptional
                  rows={3}
                  maxLength={GUEST_FEEDBACK_COMMENT_MAX}
                  value={comment}
                  error={comment.length > GUEST_FEEDBACK_COMMENT_MAX}
                  onChange={(e) => {
                    setComment(e.target.value);
                    if (submitError) setSubmitError(null);
                  }}
                />

                {submitError && (
                  <Alert variant="error" title={t("alertTitle.feedbackNotSent")}>
                    {submitError}
                  </Alert>
                )}

                <Button
                  type="submit"
                  variant="primary"
                  disabled={submitMutation.isPending}
                  className={styles.submitButton}
                >
                  {t(
                    submitMutation.isPending ? "publicFeedback.submitting" : "publicFeedback.submit"
                  )}
                </Button>
              </Stack>
            </Card>
          </form>
        )}
      </Stack>
    </main>
  );
}

PublicFeedbackPage.displayName = "PublicFeedbackPage";

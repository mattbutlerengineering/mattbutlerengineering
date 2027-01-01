import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Stack,
  Text,
  TextArea,
} from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import { GUEST_FEEDBACK_COMMENT_MAX, type GuestFeedbackContext } from "@mbe/types";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { PageHeader } from "../components/PageHeader.js";
import {
  VenueThemeScope,
  WidgetLocalePicker,
  WidgetLocaleScope,
} from "../components/booking-widget/index.js";
import { formatLongDateWithYear } from "../utils/format.js";
import { ErrorPage } from "../components/error-page/ErrorPage.js";
import { isBusyError } from "../components/error-page/is-busy-error.js";
import styles from "./PublicFeedbackPage.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

const RATINGS = [1, 2, 3, 4, 5] as const;

const FEEDBACK_TAGS = ["food", "service", "atmosphere", "value", "pacing", "drinks"] as const;
type FeedbackTag = (typeof FEEDBACK_TAGS)[number];

type SubmissionOutcome =
  | { kind: "alreadySubmitted" }
  | { kind: "positive"; rating: number }
  | { kind: "privateNote"; rating: number };

class FeedbackLoadError extends Error {
  constructor(public readonly type: "expired" | "invalid" | "busy" | "error") {
    super(type);
    this.name = "FeedbackLoadError";
  }
}

function RecoveryState({
  heading,
  description,
  action,
}: {
  heading: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <main className={styles.page}>
      <Stack align="center" justify="center" className={styles.centered}>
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

/** Login-free post-visit guest feedback page at /feedback/:token. */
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
  const queryKey = ["publicFeedback", token];
  const ratingLabelId = useId();
  const tagsLabelId = useId();
  const ratingButtonsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const submittingRef = useRef(false);

  const [rating, setRating] = useState<number | null>(null);
  const [selectedTags, setSelectedTags] = useState<FeedbackTag[]>([]);
  const [comment, setComment] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SubmissionOutcome | null>(null);
  const [prevToken, setPrevToken] = useState(token);

  if (token !== prevToken) {
    setPrevToken(token);
    setRating(null);
    setSelectedTags([]);
    setComment("");
    setErrorMessage(null);
    setOutcome(null);
  }

  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: async (): Promise<GuestFeedbackContext> => {
      try {
        return await api.reservations.getPublicFeedback(token);
      } catch (err) {
        if (err instanceof ApiClientError) {
          if (isBusyError(err)) throw new FeedbackLoadError("busy");
          if (err.statusCode === 401 && /expired/i.test(err.problemDetails.title)) {
            throw new FeedbackLoadError("expired");
          }
          if (err.statusCode < 500) throw new FeedbackLoadError("invalid");
        }
        throw new FeedbackLoadError("error");
      }
    },
    enabled: token !== "",
    retry: false,
  });

  const { data: venueConfig } = useQuery({
    queryKey: ["publicVenueConfig", data?.venueSlug],
    queryFn: () => api.venues.getPublicConfig(data!.venueSlug),
    enabled: Boolean(data?.venueSlug),
    retry: false,
  });

  const submitMutation = useMutation({
    mutationFn: (payload: { rating: number; tags?: FeedbackTag[]; comment?: string }) =>
      api.reservations.submitPublicFeedback(token, payload),
    onSuccess: (_result, payload) => {
      queryClient.setQueryData<GuestFeedbackContext>(queryKey, (prev) =>
        prev ? { ...prev, submitted: true } : prev
      );
      setErrorMessage(null);
      setOutcome(
        payload.rating >= 4
          ? { kind: "positive", rating: payload.rating }
          : { kind: "privateNote", rating: payload.rating }
      );
    },
    onError: (err) => {
      const status = err instanceof ApiClientError ? err.statusCode : 0;
      if (status === 409) {
        queryClient.setQueryData<GuestFeedbackContext>(queryKey, (prev) =>
          prev ? { ...prev, submitted: true } : prev
        );
        setErrorMessage(null);
        setOutcome({ kind: "alreadySubmitted" });
        return;
      }
      if (status === 401 || status === 404) {
        void queryClient.invalidateQueries({ queryKey });
        setErrorMessage(t("publicFeedback.linkUnavailable"));
        return;
      }
      setErrorMessage(t("publicFeedback.submitError"));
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

  const toggleTag = (tag: FeedbackTag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const selectRatingAt = (value: number, moveFocus: boolean) => {
    setRating(value);
    setErrorMessage(null);
    if (moveFocus) {
      ratingButtonsRef.current[value - 1]?.focus();
    }
  };

  const handleRatingKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentValue: number) => {
    let nextValue: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextValue = currentValue >= 5 ? 1 : currentValue + 1;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextValue = currentValue <= 1 ? 5 : currentValue - 1;
    } else if (event.key === "Home") {
      nextValue = 1;
    } else if (event.key === "End") {
      nextValue = 5;
    }
    if (nextValue !== null) {
      event.preventDefault();
      selectRatingAt(nextValue, true);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) return;
    if (rating === null) {
      setErrorMessage(t("publicFeedback.ratingRequired"));
      return;
    }
    if (comment.length > GUEST_FEEDBACK_COMMENT_MAX) {
      return;
    }
    submittingRef.current = true;
    setErrorMessage(null);
    const trimmedComment = comment.trim();
    submitMutation.mutate({
      rating,
      ...(selectedTags.length > 0 ? { tags: selectedTags } : {}),
      ...(trimmedComment ? { comment: trimmedComment } : {}),
    });
  };

  if (token === "") {
    return (
      <RecoveryState
        heading={t("publicFeedback.invalidHeading")}
        description={t("publicFeedback.invalidDescription")}
      />
    );
  }

  if (isLoading || (!data && !error)) {
    return (
      <main className={styles.page}>
        <div role="status" className={styles.column}>
          <PageHeader title={t("publicFeedback.loading")} />
        </div>
      </main>
    );
  }

  if (!data) {
    const kind = error instanceof FeedbackLoadError ? error.type : "error";
    if (kind === "busy") {
      return (
        <main className={styles.page}>
          <ErrorPage
            kind="busy"
            action={<Button onClick={() => void refetch()}>{t("errorPage.busy.action")}</Button>}
          />
        </main>
      );
    }
    if (kind === "error") {
      return (
        <RecoveryState
          heading={t("publicFeedback.errorHeading")}
          description={t("publicFeedback.errorDescription")}
          action={<Button onClick={() => void refetch()}>{t("errorBanner.retry")}</Button>}
        />
      );
    }
    const expired = kind === "expired";
    return (
      <RecoveryState
        heading={t(expired ? "publicFeedback.expiredHeading" : "publicFeedback.invalidHeading")}
        description={t(
          expired ? "publicFeedback.expiredDescription" : "publicFeedback.invalidDescription"
        )}
      />
    );
  }

  const bookAgainUrl = `/book/${encodeURIComponent(data.venueSlug)}?source=post_visit`;
  const effectiveOutcome: SubmissionOutcome | null =
    outcome ?? (data.submitted ? { kind: "alreadySubmitted" } : null);
  const activeTabStop = rating ?? 1;
  const formattedVisitDate = formatLongDateWithYear(data.visitDate, i18n.language);

  return (
    <VenueThemeScope theme={venueConfig?.theme}>
      <main className={styles.page}>
        <Stack gap="lg" className={styles.column}>
          <Stack direction="row" justify="end">
            <WidgetLocalePicker />
          </Stack>

          <PageHeader title={data.venueName} />

          <Text as="p" variant="body" color="secondary" className={styles.subtitle}>
            {t("publicFeedback.visitDate", { date: formattedVisitDate })}
          </Text>

          {effectiveOutcome ? (
            <Stack gap="md">
              <Card role="status" data-testid="feedback-confirmation">
                <Stack gap="md" className={styles.cardInset}>
                  {effectiveOutcome.kind === "positive" && (
                    <>
                      <Text as="h2" variant="display">
                        {t("publicFeedback.positiveHeading")}
                      </Text>
                      <Text as="p" variant="body" color="secondary">
                        {t("publicFeedback.positiveDescription", { venue: data.venueName })}
                      </Text>
                      <Link className={styles.bookAgainLink} to={bookAgainUrl}>
                        {t("publicFeedback.bookAgain")}
                      </Link>
                    </>
                  )}
                  {effectiveOutcome.kind === "privateNote" && (
                    <>
                      <Text as="h2" variant="display">
                        {t("publicFeedback.privateHeading")}
                      </Text>
                      <Text as="p" variant="body" color="secondary">
                        {t("publicFeedback.privateDescription", { venue: data.venueName })}
                      </Text>
                    </>
                  )}
                  {effectiveOutcome.kind === "alreadySubmitted" && (
                    <>
                      <Text as="h2" variant="display">
                        {t("publicFeedback.alreadyHeading")}
                      </Text>
                      <Text as="p" variant="body" color="secondary">
                        {t("publicFeedback.alreadyDescription", { venue: data.venueName })}
                      </Text>
                      <Link className={styles.secondaryLink} to={bookAgainUrl}>
                        {t("publicFeedback.bookAgain")}
                      </Link>
                    </>
                  )}
                </Stack>
              </Card>

              {effectiveOutcome.kind === "positive" && (
                <Card data-testid="regulars-club-prompt">
                  <Stack gap="sm" className={styles.cardInset}>
                    <Text as="h2" variant="label">
                      {t("publicFeedback.regularsHeading")}
                    </Text>
                    <Text as="p" variant="body" color="secondary">
                      {t("publicFeedback.regularsDescription", { venue: data.venueName })}
                    </Text>
                  </Stack>
                </Card>
              )}
            </Stack>
          ) : (
            <Card>
              <form className={styles.form} onSubmit={handleSubmit} noValidate>
                <Stack gap="lg" className={styles.cardInset}>
                  <Stack gap="sm">
                    <Text as="h2" id={ratingLabelId} variant="label">
                      {t("publicFeedback.ratingHeading")}
                    </Text>
                    <div
                      role="radiogroup"
                      aria-labelledby={ratingLabelId}
                      className={styles.ratingRow}
                    >
                      {RATINGS.map((value, index) => {
                        const selected = rating === value;
                        return (
                          <Button
                            key={value}
                            ref={(el) => {
                              ratingButtonsRef.current[index] = el;
                            }}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            aria-label={t("publicFeedback.ratingOption", { count: value })}
                            tabIndex={activeTabStop === value ? 0 : -1}
                            className={styles.ratingButton}
                            data-selected={selected ? "true" : "false"}
                            onClick={() => selectRatingAt(value, false)}
                            onKeyDown={(event) => handleRatingKeyDown(event, value)}
                          >
                            <Text aria-hidden="true" className={styles.ratingStar}>
                              {selected ? "★" : "☆"}
                            </Text>
                            <Text className={styles.ratingValue}>{value}</Text>
                          </Button>
                        );
                      })}
                    </div>
                  </Stack>

                  <Stack gap="sm">
                    <Text as="h2" id={tagsLabelId} variant="label">
                      {t("publicFeedback.tagsHeading")}
                    </Text>
                    <div role="group" aria-labelledby={tagsLabelId} className={styles.tagGrid}>
                      {FEEDBACK_TAGS.map((tag) => {
                        const pressed = selectedTags.includes(tag);
                        return (
                          <Button
                            key={tag}
                            type="button"
                            aria-pressed={pressed}
                            className={styles.tagButton}
                            data-pressed={pressed ? "true" : "false"}
                            onClick={() => toggleTag(tag)}
                          >
                            {t(`publicFeedback.tags.${tag}`)}
                          </Button>
                        );
                      })}
                    </div>
                  </Stack>

                  <TextArea
                    label={t("publicFeedback.commentLabel")}
                    placeholder={t("publicFeedback.commentPlaceholder")}
                    value={comment}
                    onChange={(event) => {
                      setComment(event.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    maxLength={GUEST_FEEDBACK_COMMENT_MAX}
                    rows={3}
                    showOptional
                    error={comment.length > GUEST_FEEDBACK_COMMENT_MAX}
                    hint={
                      comment.length > GUEST_FEEDBACK_COMMENT_MAX
                        ? t("publicFeedback.commentTooLong", { max: GUEST_FEEDBACK_COMMENT_MAX })
                        : t("publicFeedback.commentHint")
                    }
                  />

                  {errorMessage && (
                    <Alert variant="error" title={t("alertTitle.feedbackNotSent")}>
                      {errorMessage}
                    </Alert>
                  )}

                  <Button
                    type="submit"
                    variant="primary"
                    className={styles.submitButton}
                    disabled={submitMutation.isPending}
                  >
                    {submitMutation.isPending
                      ? t("publicFeedback.submitting")
                      : t("publicFeedback.submit")}
                  </Button>
                </Stack>
              </form>
            </Card>
          )}
        </Stack>
      </main>
    </VenueThemeScope>
  );
}

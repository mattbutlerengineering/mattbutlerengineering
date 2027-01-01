import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Badge,
  Button,
  Collapsible,
  Divider,
  Input,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
  TextArea,
  Toggle,
} from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import {
  GUEST_AGENT_TOKEN_LABEL_MAX_LENGTH,
  GUEST_AGENT_TOKEN_MAX_DEPOSIT_CENTS,
  GUEST_AGENT_TOKEN_MAX_EXPIRY_DAYS,
  GUEST_AGENT_TOKEN_MAX_PARTY_SIZE,
  GUEST_MCP_PATH,
  type GuestAgentTokenListItem,
  type MintedGuestAgentToken,
} from "@mbe/types";
import { usePublicApiClient } from "../../hooks/usePublicApiClient.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { currencySymbol } from "../../utils/format.js";
import { addDays, venueDate } from "../../utils/service-day.js";
import { parseAmountToCents } from "../events/parse-amount.js";
import { hasExpired } from "../../lib/has-expired.js";
import { ConfirmButton } from "../ConfirmButton.js";
import styles from "./GuestAssistantCard.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";
const DEFAULT_MAX_PARTY_SIZE = "4";
const DEFAULT_MAX_DEPOSIT = "0";
const MS_PER_DAY = 86_400_000;

export interface GuestAssistantCardProps {
  /** Verified reservation manage token authorizing guest agent token calls. */
  token: string;
  /** Venue IANA timezone used to format dates and resolve today's calendar day. */
  ianaTimezone: string;
  /** Venue currency code (e.g. "USD") for displaying and entering deposit caps. */
  currencyCode?: string;
}

type CopyTarget = "token" | "config";

function readProblemCode(error: unknown): string | null {
  if (!(error instanceof ApiClientError)) return null;
  const code = (error.problemDetails as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

function statusOf(error: unknown): number | undefined {
  if (error instanceof ApiClientError) return error.statusCode;
  return typeof error === "object" && error !== null && "statusCode" in error
    ? (error as { statusCode?: number }).statusCode
    : undefined;
}

function parseUtcDateMs(dateStr: string): number {
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return Number.NaN;
  return Date.UTC(year, month - 1, day);
}

/** Whole calendar days from `fromDate` to `toDate` (`YYYY-MM-DD`). */
function calendarDaysBetween(fromDate: string, toDate: string): number {
  const fromMs = parseUtcDateMs(fromDate);
  const toMs = parseUtcDateMs(toDate);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return Number.NaN;
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

function buildMcpConfigSnippet(plaintextToken: string): string {
  const origin =
    typeof window !== "undefined" && window.location?.origin ? window.location.origin : "";
  const url = `${origin}${GUEST_MCP_PATH}`;
  return JSON.stringify(
    {
      mcpServers: {
        "mbe-guest": {
          url,
          headers: {
            Authorization: `Bearer ${plaintextToken}`,
          },
        },
      },
    },
    null,
    2
  );
}

function selectTargetElement(target: HTMLInputElement | HTMLTextAreaElement | null): void {
  if (!target) return;
  target.focus();
  target.select();
}

interface MintedSecretProps {
  readonly minted: MintedGuestAgentToken;
  readonly onDone: () => void;
}

/** One-time reveal panel. The plaintext token lives strictly in local React state. */
function MintedSecret({ minted, onDone }: MintedSecretProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<CopyTarget | null>(null);
  const [copyFailed, setCopyFailed] = useState<CopyTarget | null>(null);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const configTextRef = useRef<HTMLDivElement>(null);
  const mcpSnippet = useMemo(() => buildMcpConfigSnippet(minted.token), [minted.token]);

  const copyValue = async (target: CopyTarget, value: string): Promise<void> => {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(value);
      setCopied(target);
      setCopyFailed(null);
    } catch {
      setCopied(null);
      setCopyFailed(target);
      if (target === "token") {
        selectTargetElement(tokenInputRef.current);
      } else {
        selectTargetElement(configTextRef.current?.querySelector("textarea") ?? null);
      }
    }
  };

  return (
    <div className={styles.secretPanel} data-testid="guest-assistant-secret">
      <Alert variant="warning" title={t("manageReservation.assistant.reveal.warningTitle")}>
        {t("manageReservation.assistant.reveal.warningBody", { label: minted.label })}
      </Alert>

      <Input
        ref={tokenInputRef}
        className={styles.monoField}
        label={t("manageReservation.assistant.reveal.tokenLabel")}
        value={minted.token}
        readOnly
        onFocus={(event) => event.currentTarget.select()}
      />

      <div className={styles.actions}>
        <Button
          variant="secondary"
          className={styles.touchTarget}
          onClick={() => void copyValue("token", minted.token)}
        >
          {t("manageReservation.assistant.reveal.copyToken")}
        </Button>
      </div>

      <TextArea
        ref={configTextRef}
        className={styles.monoField}
        label={t("manageReservation.assistant.reveal.configLabel")}
        hint={t("manageReservation.assistant.reveal.configHint")}
        value={mcpSnippet}
        rows={9}
        readOnly
        onFocus={(event) => event.currentTarget.select()}
      />

      {copyFailed !== null && (
        <Alert variant="error" title={t("manageReservation.assistant.reveal.copyFailedTitle")}>
          {t("manageReservation.assistant.reveal.copyFailedBody")}
        </Alert>
      )}

      <div className={styles.actions}>
        <Button
          variant="secondary"
          className={styles.touchTarget}
          onClick={() => void copyValue("config", mcpSnippet)}
        >
          {t("manageReservation.assistant.reveal.copyConfig")}
        </Button>
        <Button variant="primary" className={styles.touchTarget} onClick={onDone}>
          {t("manageReservation.assistant.reveal.done")}
        </Button>
      </div>

      <div role="status" className={styles.statusRegion}>
        {copied === "token"
          ? t("manageReservation.assistant.reveal.tokenCopied")
          : copied === "config"
            ? t("manageReservation.assistant.reveal.configCopied")
            : null}
      </div>
    </div>
  );
}

interface ConnectionItemProps {
  readonly item: GuestAgentTokenListItem;
  readonly isRevoking: boolean;
  readonly formatDate: (iso: string) => string;
  readonly formatMoney: (cents: number) => string;
  readonly onRevoke: (item: GuestAgentTokenListItem) => void;
}

function ConnectionItem({
  item,
  isRevoking,
  formatDate,
  formatMoney,
  onRevoke,
}: ConnectionItemProps) {
  const { t } = useTranslation();
  const isRevoked = item.revokedAt !== null;

  return (
    <li className={styles.item} data-testid={`guest-assistant-item-${item.id}`}>
      <div className={styles.itemInfo}>
        <div className={styles.itemHeader}>
          <Text variant="body" color="primary">
            {item.label}
          </Text>
          {isRevoked && (
            <Badge variant="neutral">{t("manageReservation.assistant.list.revokedBadge")}</Badge>
          )}
        </div>
        <Text variant="caption" color="secondary" className={styles.prefix}>
          {t("manageReservation.assistant.list.prefix", { prefix: item.prefix })}
        </Text>
        <div className={styles.scopes}>
          <Badge variant="neutral">
            {t("manageReservation.assistant.list.scopeParty", { count: item.maxPartySize })}
          </Badge>
          <Badge variant="neutral">
            {t("manageReservation.assistant.list.scopeDeposit", {
              amount: formatMoney(item.maxDepositCents),
            })}
          </Badge>
          <Badge variant={item.shareDietary ? "accent" : "neutral"}>
            {item.shareDietary
              ? t("manageReservation.assistant.list.scopeDietaryOn")
              : t("manageReservation.assistant.list.scopeDietaryOff")}
          </Badge>
          <Badge variant={item.allowCancel ? "warning" : "neutral"}>
            {item.allowCancel
              ? t("manageReservation.assistant.list.scopeCancelOn")
              : t("manageReservation.assistant.list.scopeCancelOff")}
          </Badge>
        </div>
        <Text variant="caption" color="secondary">
          {item.lastUsedAt
            ? t("manageReservation.assistant.list.lastUsed", { date: formatDate(item.lastUsedAt) })
            : t("manageReservation.assistant.list.neverUsed")}
          {" · "}
          {item.expiresAt
            ? t(
                hasExpired(item.expiresAt)
                  ? "manageReservation.assistant.list.expired"
                  : "manageReservation.assistant.list.expires",
                { date: formatDate(item.expiresAt) }
              )
            : t("manageReservation.assistant.list.neverExpires")}
        </Text>
      </div>
      {!isRevoked && (
        <ConfirmButton
          variant="secondary"
          className={styles.touchTarget}
          disabled={isRevoking}
          aria-label={t("manageReservation.assistant.list.revokeNamed", { label: item.label })}
          ask={{
            title: t("manageReservation.assistant.list.revokeAsk.title", { label: item.label }),
            description: t("manageReservation.assistant.list.revokeAsk.description"),
            confirmLabel: t("manageReservation.assistant.list.revokeAsk.confirm"),
            keepLabel: t("manageReservation.assistant.list.revokeAsk.keep"),
          }}
          onConfirm={() => onRevoke(item)}
        >
          {t("manageReservation.assistant.list.revoke")}
        </ConfirmButton>
      )}
    </li>
  );
}

/**
 * "Connect your AI assistant" card (#13695) on `ManageReservationPage`: lets a
 * guest mint mandate-scoped `mbe_gat_...` tokens, copy the MCP JSON config once,
 * inspect active/revoked connections, and revoke access.
 */
export function GuestAssistantCard({
  token,
  ianaTimezone,
  currencyCode = "USD",
}: GuestAssistantCardProps) {
  const { t, i18n } = useTranslation();
  const api = usePublicApiClient({ baseUrl: API_BASE });
  const normalizedCurrency = currencyCode.toUpperCase();
  const format = useVenueFormat({ ianaTimezone, currencyCode: normalizedCurrency });
  const symbol = currencySymbol(normalizedCurrency, i18n.language);

  const [today] = useState(() => venueDate(new Date(), ianaTimezone));
  const minExpiryDate = addDays(today, 1);
  const maxExpiryDate = addDays(today, GUEST_AGENT_TOKEN_MAX_EXPIRY_DAYS);

  const [connections, setConnections] = useState<GuestAgentTokenListItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<"unavailable" | "failed" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [label, setLabel] = useState("");
  const [maxPartySize, setMaxPartySize] = useState(DEFAULT_MAX_PARTY_SIZE);
  const [maxDeposit, setMaxDeposit] = useState(DEFAULT_MAX_DEPOSIT);
  const [shareDietary, setShareDietary] = useState(false);
  const [allowCancel, setAllowCancel] = useState(false);
  const [expiryDate, setExpiryDate] = useState("");

  const [isMinting, setIsMinting] = useState(false);
  // The form is a deliberate, rare step: folded behind one button so it never outweighs the booking.
  const [formOpen, setFormOpen] = useState(false);
  // Null until the connections load: one the guest can revoke opens the card (#15402).
  const [open, setOpen] = useState<boolean | null>(null);
  const labelInputRef = useRef<HTMLInputElement>(null);
  const openForm = () => {
    setFormOpen(true);
    // The button that had focus is gone once the form opens; the first field takes it.
    requestAnimationFrame(() => labelInputRef.current?.focus());
  };
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [mintedEntry, setMintedEntry] = useState<{
    manageToken: string;
    value: MintedGuestAgentToken;
  } | null>(null);

  const apiRef = useRef(api.guestAgentTokens);
  const activeTokenRef = useRef(token);
  const mountedRef = useRef(true);
  const mintingRef = useRef(false);
  const revokingRef = useRef<string | null>(null);

  useEffect(() => {
    apiRef.current = api.guestAgentTokens;
  }, [api.guestAgentTokens]);

  useEffect(() => {
    activeTokenRef.current = token;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeTokenRef.current = "";
      setMintedEntry(null);
    };
  }, [token]);

  const applyLoadSuccess = useCallback(
    (targetToken: string, items: GuestAgentTokenListItem[]) => {
      if (!mountedRef.current || activeTokenRef.current !== targetToken) return;
      setConnections(items);
      setOpen((current) => current ?? items.some((item) => item.revokedAt === null));
      setLoadError(null);
      setIsLoading(false);
    },
    [setOpen]
  );

  const applyLoadFailure = useCallback((targetToken: string, err: unknown) => {
    if (!mountedRef.current || activeTokenRef.current !== targetToken) return;
    // A link past its 7 days still opens the booking, but no retry will let it manage connections.
    const unavailable = readProblemCode(err) === "GUEST_PROFILE_REQUIRED" || statusOf(err) === 410;
    setLoadError(unavailable ? "unavailable" : "failed");
    setIsLoading(false);
  }, []);

  const handleRetryLoad = useCallback(
    async (targetToken: string): Promise<void> => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const items = await apiRef.current.list(targetToken);
        applyLoadSuccess(targetToken, items);
      } catch (err) {
        applyLoadFailure(targetToken, err);
      }
    },
    [applyLoadFailure, applyLoadSuccess]
  );

  useEffect(() => {
    let live = true;
    apiRef.current
      .list(token)
      .then((items) => {
        if (live) applyLoadSuccess(token, items);
      })
      .catch((err: unknown) => {
        if (live) applyLoadFailure(token, err);
      });
    return () => {
      live = false;
    };
  }, [applyLoadFailure, applyLoadSuccess, token]);

  const minted = mintedEntry?.manageToken === token ? mintedEntry.value : null;

  const formatDate = useCallback(
    (iso: string) => format.formatInstant(iso, { dateStyle: "medium" }),
    [format]
  );

  const handleMint = async (): Promise<void> => {
    if (mintingRef.current) return;
    setActionError(null);
    setStatusMessage(null);

    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setActionError(t("manageReservation.assistant.form.labelRequired"));
      return;
    }

    const parsedParty = Number(maxPartySize);
    if (
      !Number.isInteger(parsedParty) ||
      parsedParty < 1 ||
      parsedParty > GUEST_AGENT_TOKEN_MAX_PARTY_SIZE
    ) {
      setActionError(
        t("manageReservation.assistant.form.partySizeInvalid", {
          max: GUEST_AGENT_TOKEN_MAX_PARTY_SIZE,
        })
      );
      return;
    }

    const maxDepositCents = parseAmountToCents(maxDeposit, normalizedCurrency);
    if (maxDepositCents === null || maxDepositCents > GUEST_AGENT_TOKEN_MAX_DEPOSIT_CENTS) {
      setActionError(
        t("manageReservation.assistant.form.depositInvalid", {
          max: format.formatMoney(GUEST_AGENT_TOKEN_MAX_DEPOSIT_CENTS),
        })
      );
      return;
    }
    let expiresInDays: number | undefined;
    if (expiryDate) {
      const diff = calendarDaysBetween(today, expiryDate);
      if (!Number.isFinite(diff) || diff < 1 || diff > GUEST_AGENT_TOKEN_MAX_EXPIRY_DAYS) {
        setActionError(
          t("manageReservation.assistant.form.expiryInvalid", {
            max: GUEST_AGENT_TOKEN_MAX_EXPIRY_DAYS,
          })
        );
        return;
      }
      expiresInDays = diff;
    }

    const requestToken = token;
    mintingRef.current = true;
    setIsMinting(true);
    try {
      const created = await apiRef.current.mint(requestToken, {
        label: trimmedLabel,
        maxPartySize: parsedParty,
        maxDepositCents,
        shareDietary,
        allowCancel,
        ...(expiresInDays !== undefined ? { expiresInDays } : {}),
      });
      if (!mountedRef.current || activeTokenRef.current !== requestToken) return;
      setMintedEntry({ manageToken: requestToken, value: created });
      setConnections((prev) => [
        {
          id: created.id,
          venueId: created.venueId,
          guestId: created.guestId,
          prefix: created.prefix,
          label: created.label,
          maxPartySize: created.maxPartySize,
          maxDepositCents: created.maxDepositCents,
          shareDietary: created.shareDietary,
          allowCancel: created.allowCancel,
          expiresAt: created.expiresAt,
          revokedAt: created.revokedAt,
          lastUsedAt: created.lastUsedAt,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
          auditCount: 0,
        },
        ...prev,
      ]);
      setLabel("");
      setMaxPartySize(DEFAULT_MAX_PARTY_SIZE);
      setMaxDeposit(DEFAULT_MAX_DEPOSIT);
      setShareDietary(false);
      setAllowCancel(false);
      setExpiryDate("");
    } catch (err) {
      if (!mountedRef.current || activeTokenRef.current !== requestToken) return;
      if (readProblemCode(err) === "GUEST_PROFILE_REQUIRED") {
        setLoadError("unavailable");
      } else if (statusOf(err) === 409) {
        setActionError(t("manageReservation.assistant.errors.limitReached"));
      } else {
        setActionError(t("manageReservation.assistant.errors.mintFailed"));
      }
    } finally {
      mintingRef.current = false;
      if (mountedRef.current) setIsMinting(false);
    }
  };

  const handleRevoke = async (target: GuestAgentTokenListItem): Promise<void> => {
    if (revokingRef.current !== null) return;
    const requestToken = token;
    revokingRef.current = target.id;
    setRevokingId(target.id);
    setActionError(null);
    setStatusMessage(null);
    try {
      await apiRef.current.revoke(requestToken, target.id);
      if (!mountedRef.current || activeTokenRef.current !== requestToken) return;
      const revokedAt = new Date().toISOString();
      setConnections((prev) =>
        prev.map((item) => (item.id === target.id ? { ...item, revokedAt } : item))
      );
      setStatusMessage(
        t("manageReservation.assistant.list.revokedStatus", { label: target.label })
      );
    } catch {
      if (!mountedRef.current || activeTokenRef.current !== requestToken) return;
      setActionError(t("manageReservation.assistant.errors.revokeFailed", { label: target.label }));
    } finally {
      revokingRef.current = null;
      if (mountedRef.current) setRevokingId(null);
    }
  };

  // No linked guest profile: connections can never work, so show nothing (#14002).
  if (loadError === "unavailable") return null;

  let listContent;
  if (isLoading) {
    listContent = (
      <SkeletonGroup>
        <Skeleton variant="text" width="100%" height={64} />
      </SkeletonGroup>
    );
  } else if (loadError === "failed") {
    listContent = (
      <Alert variant="error" title={t("manageReservation.assistant.errors.loadTitle")}>
        <Text variant="body">{t("manageReservation.assistant.errors.loadBody")}</Text>
        <div className={styles.errorActions}>
          <Button
            variant="secondary"
            className={styles.touchTarget}
            onClick={() => void handleRetryLoad(token)}
          >
            {t("manageReservation.assistant.errors.retry")}
          </Button>
        </div>
      </Alert>
    );
  } else if (connections.length === 0) {
    listContent = (
      <Text variant="body" color="secondary">
        {t("manageReservation.assistant.list.empty")}
      </Text>
    );
  } else {
    listContent = (
      <ul className={styles.list}>
        {connections.map((item) => (
          <ConnectionItem
            key={item.id}
            item={item}
            isRevoking={revokingId === item.id}
            formatDate={formatDate}
            formatMoney={format.formatMoney}
            onRevoke={(target) => void handleRevoke(target)}
          />
        ))}
      </ul>
    );
  }

  return (
    <div data-testid="guest-assistant-card">
      <Collapsible
        trigger={t("manageReservation.assistant.heading")}
        headingTag="h2"
        open={open ?? false}
        onOpenChange={setOpen}
        className={styles.fold}
      >
        <Stack gap="md" className={styles.cardInset}>
          <Text variant="body" color="secondary">
            {t("manageReservation.assistant.description")}
          </Text>

          {actionError !== null && (
            <Alert variant="error" title={t("manageReservation.assistant.errors.actionTitle")}>
              {actionError}
            </Alert>
          )}

          {minted ? (
            <MintedSecret minted={minted} onDone={() => setMintedEntry(null)} />
          ) : !formOpen ? (
            <div className={styles.actions}>
              <Button variant="secondary" className={styles.touchTarget} onClick={openForm}>
                {t("manageReservation.assistant.open")}
              </Button>
            </div>
          ) : (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void handleMint();
              }}
            >
              <Input
                ref={labelInputRef}
                label={t("manageReservation.assistant.form.labelField")}
                placeholder={t("manageReservation.assistant.form.labelPlaceholder")}
                maxLength={GUEST_AGENT_TOKEN_LABEL_MAX_LENGTH}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                disabled={isMinting}
              />

              <div className={styles.formRow}>
                <Input
                  type="number"
                  min={1}
                  max={GUEST_AGENT_TOKEN_MAX_PARTY_SIZE}
                  step={1}
                  inputMode="numeric"
                  label={t("manageReservation.assistant.form.maxPartyLabel")}
                  value={maxPartySize}
                  onChange={(event) => setMaxPartySize(event.target.value)}
                  disabled={isMinting}
                />
                <Input
                  type="text"
                  inputMode="decimal"
                  label={t("manageReservation.assistant.form.maxDepositLabel", { symbol })}
                  hint={t("manageReservation.assistant.form.maxDepositHint")}
                  value={maxDeposit}
                  onChange={(event) => setMaxDeposit(event.target.value)}
                  disabled={isMinting}
                />
              </div>

              <Input
                type="date"
                min={minExpiryDate}
                max={maxExpiryDate}
                label={t("manageReservation.assistant.form.expiryLabel")}
                hint={t("manageReservation.assistant.form.expiryHint")}
                showOptional
                value={expiryDate}
                onChange={(event) => setExpiryDate(event.target.value)}
                disabled={isMinting}
              />

              <div className={styles.toggleRow}>
                <Toggle
                  className={styles.touchTarget}
                  label={t("manageReservation.assistant.form.shareDietaryLabel")}
                  hint={t("manageReservation.assistant.form.shareDietaryHint")}
                  checked={shareDietary}
                  onCheckedChange={setShareDietary}
                  disabled={isMinting}
                />
                <Toggle
                  className={styles.touchTarget}
                  label={t("manageReservation.assistant.form.allowCancelLabel")}
                  hint={t("manageReservation.assistant.form.allowCancelHint")}
                  checked={allowCancel}
                  onCheckedChange={setAllowCancel}
                  disabled={isMinting}
                />
              </div>

              <div className={styles.actions}>
                <Button
                  type="submit"
                  variant="primary"
                  className={styles.touchTarget}
                  isLoading={isMinting}
                  loadingText={t("manageReservation.assistant.form.creating")}
                >
                  {t("manageReservation.assistant.form.submit")}
                </Button>
              </div>
            </form>
          )}

          <Divider spacing="compact" />

          <Text as="h3" variant="label" color="secondary">
            {t("manageReservation.assistant.list.heading")}
          </Text>

          {listContent}

          <div role="status" className={styles.statusRegion}>
            {statusMessage}
          </div>
        </Stack>
      </Collapsible>
    </div>
  );
}

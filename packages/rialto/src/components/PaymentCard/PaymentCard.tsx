import { forwardRef, useId, useState, type HTMLAttributes } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Wifi } from "lucide-react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { TiltCard } from "../TiltCard/TiltCard";
import styles from "./PaymentCard.module.css";

type PaymentCardNetwork = "visa" | "mastercard" | "amex" | "discover" | "generic";
type PaymentCardStatus = "active" | "depositHeld" | "cardOnFile" | "expired";
type PaymentCardField = "number" | "name" | "expiry" | "cvc";
type PaymentCardVariant = "velvet" | "elevated" | "tinted";

const BULLET = "\u2022";

/** Detects a card network from leading PAN digits. */
export function detectCardNetwork(input?: string): PaymentCardNetwork {
  const digits = (input ?? "").replace(/\D/g, "");
  if (!digits) return "generic";
  if (digits.startsWith("4")) return "visa";
  if (/^3[47]/.test(digits)) return "amex";
  if (/^(5[1-5]|2(22[1-9]|2[3-9]\d|[3-6]\d{2}|7[01]\d|720))/.test(digits)) return "mastercard";
  if (/^(6011|65|64[4-9])/.test(digits)) return "discover";
  return "generic";
}

/** Formats a card number masked to the last 4 digits using network-specific grouping. */
export function formatMaskedCardNumber(
  input: string | undefined,
  network: PaymentCardNetwork,
  mask = true
): string {
  const digits = (input ?? "").replace(/\D/g, "");
  const isAmex = network === "amex";
  const maxLen = isAmex ? 15 : 16;
  const trimmed = digits.slice(-maxLen);

  let chars: string[];
  if (!trimmed) {
    chars = Array.from({ length: maxLen }, () => BULLET);
  } else if (mask) {
    const visibleCount = Math.min(4, trimmed.length);
    const tail = trimmed.slice(-visibleCount);
    const hiddenCount = Math.max(0, maxLen - visibleCount);
    chars = [...Array.from({ length: hiddenCount }, () => BULLET), ...tail.split("")];
  } else {
    const padCount = Math.max(0, maxLen - trimmed.length);
    chars = [...trimmed.split(""), ...Array.from({ length: padCount }, () => BULLET)];
  }

  if (isAmex) {
    return `${chars.slice(0, 4).join("")} ${chars.slice(4, 10).join("")} ${chars.slice(10, 15).join("")}`;
  }
  return `${chars.slice(0, 4).join("")} ${chars.slice(4, 8).join("")} ${chars.slice(8, 12).join("")} ${chars.slice(12, 16).join("")}`;
}

function EmvChip() {
  return (
    <svg
      className={styles.chip}
      viewBox="0 0 36 26"
      width="36"
      height="26"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="1" y="1" width="34" height="24" rx="4" stroke="currentColor" strokeWidth="1.25" />
      <path
        d="M1 9h10M25 9h10M1 17h10M25 17h10M11 1v24M25 1v24M11 13h14"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.7"
      />
    </svg>
  );
}

function NetworkEmblem({ network, label }: { network: PaymentCardNetwork; label: string }) {
  return (
    <span className={styles.network} data-network={network}>
      {network === "mastercard" && (
        <svg
          className={styles.networkMark}
          viewBox="0 0 28 18"
          width="28"
          height="18"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="10" cy="9" r="7" fill="currentColor" fillOpacity="0.55" />
          <circle cx="18" cy="9" r="7" fill="currentColor" fillOpacity="0.3" />
        </svg>
      )}
      <span className={styles.networkText}>{label}</span>
    </span>
  );
}

/**
 * Interactive 3D payment card preview built on `TiltCard`, with masked card
 * numbers, auto-detected network emblem, EMV chip, contactless glyph, status
 * badge, gliding active-field focus frame, and back-of-card CVC/policy face.
 *
 * Not for collecting raw card input — pair with your payment processor's secure fields.
 *
 * @example
 * <PaymentCard cardNumber="4242424242424242" cardholderName="Avery Chen" expiry="09/28" status="depositHeld" />
 * @keyboard Enter / Space - Flips between the front and back faces when the flip button is focused
 */
export interface PaymentCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Card number or last 4 digits; masked by default except the trailing 4 digits. */
  cardNumber?: string;
  /** Keep leading digits masked as bullets. @default true */
  maskNumber?: boolean;
  /** Cardholder name shown on the front face. */
  cardholderName?: string;
  /** Expiration date in `MM/YY` format. */
  expiry?: string;
  /** Explicit card network emblem; auto-detected from `cardNumber` when omitted. */
  network?: PaymentCardNetwork;
  /** Optional security code shown (masked by default) on the back face. */
  cvc?: string;
  /** Reveal `cvc` characters on the back face instead of masking them. @default false */
  revealCvc?: boolean;
  /** Optional short status badge (e.g., `"depositHeld"`, `"cardOnFile"`). */
  status?: PaymentCardStatus;
  /** Custom text overriding the localized status badge label. */
  statusLabel?: string;
  /** Optional short hold/cancellation policy summary shown on the back face. */
  policySummary?: string;
  /** Highlights the corresponding slot and flips to the back when `"cvc"`. */
  activeField?: PaymentCardField | null;
  /** Visual surface variant using Rialto semantic tokens. @default "velvet" */
  variant?: PaymentCardVariant;
  /** Controlled flipped state (`true` shows the back face). */
  flipped?: boolean;
  /** Initial flipped state in uncontrolled mode. @default false */
  defaultFlipped?: boolean;
  /** Called when the card flips between front and back. */
  onFlipChange?: (flipped: boolean) => void;
  /** Enable cursor-tracking 3D spring tilt. @default true */
  tilt?: boolean;
  /** Render the accessible flip toggle button. @default true */
  showFlipButton?: boolean;
}

export const PaymentCard = forwardRef<HTMLDivElement, PaymentCardProps>(
  (
    {
      cardNumber,
      maskNumber = true,
      cardholderName,
      expiry,
      network,
      cvc,
      revealCvc = false,
      status,
      statusLabel,
      policySummary,
      activeField = null,
      variant = "velvet",
      flipped,
      defaultFlipped = false,
      onFlipChange,
      tilt = true,
      showFlipButton = true,
      className,
      "aria-label": ariaLabel,
      ...rest
    },
    forwardedRef
  ) => {
    const { messages } = useRialtoLocale();
    const motionPreset = useMotionPreset();
    const frameLayoutId = useId();

    const resolvedNetwork = network ?? detectCardNetwork(cardNumber);
    const networkLabel = messages.paymentCard.networkLabels[resolvedNetwork];
    const formattedNumber = formatMaskedCardNumber(cardNumber, resolvedNetwork, maskNumber);
    const displayName = cardholderName?.trim() || messages.paymentCard.placeholderName;
    const displayExpiry = expiry?.trim() || messages.paymentCard.placeholderExpiry;
    const badgeText = statusLabel ?? (status ? messages.paymentCard.statusLabels[status] : null);
    const cvcLength = resolvedNetwork === "amex" ? 4 : 3;
    const displayCvc =
      revealCvc && cvc
        ? cvc.replace(/\D/g, "").slice(0, cvcLength)
        : Array.from({ length: cvcLength }, () => BULLET).join("");

    const cvcHint =
      resolvedNetwork === "amex" ? messages.paymentCard.cvcHintAmex : messages.paymentCard.cvcHint;

    const [uncontrolledFlipped, setUncontrolledFlipped] = useState(
      () => activeField === "cvc" || defaultFlipped
    );
    const [syncedActiveField, setSyncedActiveField] = useState<PaymentCardField | null>(
      activeField
    );

    // Sync activeField === "cvc" transitions into uncontrolled flip state
    // during render (no effect lag / react-hooks/set-state-in-effect) while
    // keeping the flip button interactive afterward.
    if (syncedActiveField !== activeField) {
      const prevActiveField = syncedActiveField;
      setSyncedActiveField(activeField);
      if (flipped === undefined) {
        if (activeField === "cvc") {
          setUncontrolledFlipped(true);
        } else if (prevActiveField === "cvc") {
          setUncontrolledFlipped(false);
        }
      }
    }

    const isControlled = flipped !== undefined;
    const effectiveFlipped = isControlled ? flipped : uncontrolledFlipped;
    const surfaceAttr = variant === "velvet" ? "velvet" : undefined;

    const handleFlipChange = (next: boolean) => {
      if (!isControlled) {
        setUncontrolledFlipped(next);
      }
      onFlipChange?.(next);
    };

    const variantClass =
      variant === "elevated"
        ? styles.elevated
        : variant === "tinted"
          ? styles.tinted
          : styles.velvet;

    const focusFrame = (
      <motion.span
        layoutId={frameLayoutId}
        className={styles.focusFrame}
        transition={motionPreset.spring}
        aria-hidden="true"
      />
    );

    const frontFace = (
      <div className={cn(styles.surface, variantClass)} data-surface={surfaceAttr}>
        <div className={styles.meshLayer} aria-hidden="true" />
        <div className={styles.frontLayout}>
          <div className={styles.topRow}>
            <div className={styles.hardware}>
              <EmvChip />
              <Wifi size={16} className={styles.contactless} aria-hidden="true" />
            </div>
            {badgeText && (
              <span className={styles.statusBadge} data-status={status}>
                {badgeText}
              </span>
            )}
          </div>

          <div
            className={styles.numberField}
            data-active-field={activeField === "number" ? "number" : undefined}
          >
            {activeField === "number" && focusFrame}
            <span className={styles.srLabel}>{messages.paymentCard.cardNumberLabel}</span>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={formattedNumber}
                className={styles.number}
                initial={motionPreset.reduced ? false : { opacity: 0.45, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={motionPreset.reduced ? { opacity: 0 } : { opacity: 0.45, y: -3 }}
                transition={motionPreset.precision}
              >
                {formattedNumber}
              </motion.span>
            </AnimatePresence>
          </div>

          <div className={styles.bottomRow}>
            <div
              className={styles.metaField}
              data-active-field={activeField === "name" ? "name" : undefined}
            >
              {activeField === "name" && focusFrame}
              <span className={styles.metaLabel}>{messages.paymentCard.cardholderLabel}</span>
              <span className={styles.metaValue}>{displayName}</span>
            </div>

            <div
              className={styles.metaField}
              data-active-field={activeField === "expiry" ? "expiry" : undefined}
            >
              {activeField === "expiry" && focusFrame}
              <span className={styles.metaLabel}>{messages.paymentCard.expiresLabel}</span>
              <span className={styles.metaValue}>{displayExpiry}</span>
            </div>

            <NetworkEmblem network={resolvedNetwork} label={networkLabel} />
          </div>
        </div>
      </div>
    );

    const backFace = (
      <div className={cn(styles.surface, variantClass)} data-surface={surfaceAttr}>
        <div className={styles.meshLayer} aria-hidden="true" />
        <div className={styles.backLayout}>
          <div className={styles.magStripe} aria-hidden="true" />

          <div className={styles.signatureRow}>
            <div className={styles.signatureStrip}>
              <span className={styles.signatureLabel}>
                {messages.paymentCard.authorizedSignature}
              </span>
            </div>
            <div
              className={styles.cvcBox}
              data-active-field={activeField === "cvc" ? "cvc" : undefined}
            >
              {activeField === "cvc" && focusFrame}
              <span className={styles.cvcLabel}>{messages.paymentCard.securityCodeLabel}</span>
              <span className={styles.cvcValue}>{displayCvc}</span>
            </div>
          </div>

          <div className={styles.backFooter}>
            {policySummary ? (
              <div className={styles.policyBlock}>
                <span className={styles.metaLabel}>{messages.paymentCard.policyHeading}</span>
                <p className={styles.policyText}>{policySummary}</p>
              </div>
            ) : (
              <p className={styles.policyText}>{cvcHint}</p>
            )}
            <NetworkEmblem network={resolvedNetwork} label={networkLabel} />
          </div>
        </div>
      </div>
    );

    return (
      <TiltCard
        ref={forwardedRef}
        aria-label={ariaLabel ?? messages.paymentCard.regionLabel}
        front={frontFace}
        back={backFace}
        flipped={effectiveFlipped}
        defaultFlipped={defaultFlipped}
        onFlipChange={handleFlipChange}
        tilt={tilt}
        showFlipButton={showFlipButton}
        className={className}
        {...rest}
      />
    );
  }
);

PaymentCard.displayName = "PaymentCard";

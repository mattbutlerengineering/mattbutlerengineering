import { forwardRef, useMemo, useState, type HTMLAttributes } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { cn } from "../../utils/class-composer";
import { TiltCard } from "../TiltCard/TiltCard";
import styles from "./LoyaltyCard.module.css";

type LoyaltyCardPattern = "guilloche" | "arch" | "lattice" | "contour";

/** Extracts up to two uppercase initials from a venue name for the logo fallback. */
export function getVenueMonogram(venueName: string): string {
  const words = venueName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "\u2022";
  if (words.length === 1) return (words[0] ?? "").slice(0, 1).toUpperCase();
  return `${(words[0] ?? "").slice(0, 1)}${(words[1] ?? "").slice(0, 1)}`.toUpperCase();
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function isFinderCell(row: number, col: number, size: number): boolean | null {
  const inCorner = (r: number, c: number) => r < 3 && c < 3;
  if (inCorner(row, col)) return !(row === 1 && col === 1);
  if (inCorner(row, size - 1 - col)) return !(row === 1 && col === size - 2);
  if (inCorner(size - 1 - row, col)) return !(row === size - 2 && col === 1);
  return null;
}

function PassCodeSvg({ seed, label }: { seed: string; label: string }) {
  const cells = useMemo(() => {
    const size = 9;
    let state = hashSeed(seed || "rialto-member");
    const list: { x: number; y: number }[] = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const finder = isFinderCell(r, c, size);
        let filled: boolean;
        if (finder !== null) {
          filled = finder;
        } else {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          filled = (state & 1) === 1;
        }
        if (filled) list.push({ x: c, y: r });
      }
    }
    return list;
  }, [seed]);

  return (
    <svg
      role="img"
      aria-label={label}
      className={styles.qr}
      viewBox="0 0 9 9"
      width="68"
      height="68"
      shapeRendering="crispEdges"
    >
      {cells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x}
          y={cell.y}
          width="0.92"
          height="0.92"
          rx="0.12"
          fill="currentColor"
        />
      ))}
    </svg>
  );
}

function ProceduralPattern({ pattern }: { pattern: LoyaltyCardPattern }) {
  return (
    <svg
      className={styles.pattern}
      data-pattern={pattern}
      viewBox="0 0 360 227"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      {pattern === "guilloche" && (
        <g stroke="currentColor" strokeWidth="0.9">
          <ellipse cx="290" cy="40" rx="140" ry="72" strokeOpacity="0.22" />
          <ellipse cx="290" cy="40" rx="116" ry="56" strokeOpacity="0.2" />
          <ellipse cx="290" cy="40" rx="92" ry="40" strokeOpacity="0.18" />
          <ellipse cx="60" cy="200" rx="135" ry="68" strokeOpacity="0.16" />
          <ellipse cx="60" cy="200" rx="108" ry="50" strokeOpacity="0.14" />
          <path d="M-10 140 Q90 80 190 130 T380 95" strokeOpacity="0.18" />
          <path d="M-10 156 Q90 96 190 146 T380 111" strokeOpacity="0.14" />
        </g>
      )}
      {pattern === "arch" && (
        <g stroke="currentColor" strokeWidth="1">
          <path d="M210 227 V110 A70 70 0 0 1 350 110 V227" strokeOpacity="0.2" />
          <path d="M232 227 V116 A48 48 0 0 1 328 116 V227" strokeOpacity="0.18" />
          <path d="M254 227 V124 A26 26 0 0 1 306 124 V227" strokeOpacity="0.15" />
          <path d="M-20 227 V150 A62 62 0 0 1 104 150 V227" strokeOpacity="0.12" />
        </g>
      )}
      {pattern === "lattice" && (
        <g stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.16">
          <path d="M0 40 L200 240M60 -20 L260 180M120 -20 L340 200M200 -20 L380 160M280 -20 L380 80" />
          <path d="M0 190 L210 -20M80 240 L310 10M160 240 L380 20M240 240 L380 100" />
        </g>
      )}
      {pattern === "contour" && (
        <g stroke="currentColor" strokeWidth="1" strokeOpacity="0.18">
          <path d="M-10 60 C70 20, 140 120, 230 75 S330 10, 380 55" />
          <path d="M-10 92 C78 52, 152 146, 240 105 S332 42, 380 84" />
          <path d="M-10 124 C86 84, 164 176, 252 135 S334 74, 380 116" />
          <path d="M-10 156 C92 116, 176 202, 264 166 S336 106, 380 148" />
          <path d="M-10 188 C98 148, 188 228, 276 196 S338 138, 380 180" />
        </g>
      )}
    </svg>
  );
}

/**
 * Venue-themed 3D interactive loyalty card built on `TiltCard`. Renders a
 * bespoke procedural SVG background driven by `--rialto-accent`, `--rialto-surface`,
 * `--rialto-surface-elevated`, and `--rialto-text-primary`, with monogram fallback
 * when `logoUrl` is missing or fails to load, plus a back-of-card member ID,
 * deterministic pass-code placeholder, and perks summary.
 *
 * Not for payment details — use `PaymentCard` for deposit or card-on-file previews.
 *
 * @example
 * <LoyaltyCard venueName="Osteria Rialto" memberName="Elena Rossi" tier="Gold" points={2450} visits={12} />
 * @keyboard Enter / Space - Flips between the front and back faces when the flip button is focused
 */
export interface LoyaltyCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Venue display name shown on the card header and used for monogram fallback. */
  venueName: string;
  /** Optional venue logo URL; gracefully falls back to monogram initials on load error. */
  logoUrl?: string;
  /** Loyalty member's display name. */
  memberName: string;
  /** Optional membership tier label (e.g., `"Gold"`, `"Cellar Club"`). */
  tier?: string;
  /** Optional loyalty points balance, formatted with the active locale. */
  points?: number;
  /** Custom label for the points value; defaults to the localized string. */
  pointsLabel?: string;
  /** Optional lifetime visit count formatted with the active locale's plural rule. */
  visits?: number;
  /** Member identifier shown on the back face and used to seed the pass code. */
  memberId?: string;
  /** Optional seed overriding `memberId` for the deterministic QR placeholder. */
  qrValue?: string;
  /** Optional list of member perks shown on the back face. */
  perks?: readonly string[];
  /** Procedural geometric background pattern. @default "guilloche" */
  pattern?: LoyaltyCardPattern;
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

export const LoyaltyCard = forwardRef<HTMLDivElement, LoyaltyCardProps>(
  (
    {
      venueName,
      logoUrl,
      memberName,
      tier,
      points,
      pointsLabel,
      visits,
      memberId,
      qrValue,
      perks,
      pattern = "guilloche",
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
    const { locale, messages } = useRialtoLocale();
    const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);

    const normalizedLogoUrl = logoUrl?.trim() || undefined;
    const showLogo = Boolean(normalizedLogoUrl) && failedLogoUrl !== normalizedLogoUrl;
    const monogram = getVenueMonogram(venueName);
    const formattedPoints =
      typeof points === "number" && Number.isFinite(points)
        ? new Intl.NumberFormat(locale).format(points)
        : null;
    const formattedVisits =
      typeof visits === "number" && Number.isFinite(visits) ? messages.visitCount(visits) : null;
    const passSeed = qrValue ?? memberId ?? venueName;

    const frontFace = (
      <div className={styles.surface}>
        <div className={styles.ambient} aria-hidden="true" />
        <ProceduralPattern pattern={pattern} />
        <div className={styles.accentBar} aria-hidden="true" />

        <div className={styles.frontLayout}>
          <div className={styles.header}>
            <div className={styles.brand}>
              {showLogo ? (
                <img
                  src={normalizedLogoUrl}
                  alt=""
                  className={styles.logo}
                  onError={() => setFailedLogoUrl(normalizedLogoUrl ?? null)}
                />
              ) : (
                <span className={styles.monogram} aria-hidden="true">
                  {monogram}
                </span>
              )}
              <span className={styles.venueName}>{venueName}</span>
            </div>
            {tier && <span className={styles.tierBadge}>{tier}</span>}
          </div>

          <div className={styles.memberBlock}>
            <span className={styles.metaLabel}>{messages.loyaltyCard.memberLabel}</span>
            <span className={styles.memberName}>{memberName}</span>
          </div>

          <div className={styles.footer}>
            {formattedPoints !== null && (
              <div className={styles.stat}>
                <span className={styles.metaLabel}>
                  {pointsLabel ?? messages.loyaltyCard.pointsLabel}
                </span>
                <span className={styles.statValue}>{formattedPoints}</span>
              </div>
            )}
            {formattedVisits !== null && (
              <div className={styles.stat}>
                <span className={styles.statValue}>{formattedVisits}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );

    const backFace = (
      <div className={styles.surface}>
        <div className={styles.ambient} aria-hidden="true" />
        <ProceduralPattern pattern={pattern} />

        <div className={styles.backLayout}>
          <div className={styles.passColumn}>
            <div className={styles.qrFrame}>
              <PassCodeSvg
                seed={passSeed}
                label={messages.loyaltyCard.qrLabel(memberId ?? venueName)}
              />
            </div>
            <span className={styles.scanPrompt}>{messages.loyaltyCard.scanPrompt}</span>
          </div>

          <div className={styles.detailsColumn}>
            {memberId && (
              <div className={styles.memberIdBlock}>
                <span className={styles.metaLabel}>{messages.loyaltyCard.memberIdLabel}</span>
                <span className={styles.memberId}>{memberId}</span>
              </div>
            )}

            {perks && perks.length > 0 && (
              <div className={styles.perksBlock}>
                <span className={styles.metaLabel}>{messages.loyaltyCard.perksHeading}</span>
                <ul className={styles.perksList}>
                  {perks.map((perk) => (
                    <li key={perk} className={styles.perkItem}>
                      {perk}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>
    );

    return (
      <TiltCard
        ref={forwardedRef}
        aria-label={ariaLabel ?? messages.loyaltyCard.regionLabel(venueName)}
        front={frontFace}
        back={backFace}
        flipped={flipped}
        defaultFlipped={defaultFlipped}
        onFlipChange={onFlipChange}
        tilt={tilt}
        showFlipButton={showFlipButton}
        className={cn(styles.card, className)}
        {...rest}
      />
    );
  }
);

LoyaltyCard.displayName = "LoyaltyCard";

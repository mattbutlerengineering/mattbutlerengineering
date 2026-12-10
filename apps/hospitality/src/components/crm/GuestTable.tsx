import { memo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useVenueFormat, type VenueFormat } from "../../hooks/useVenueFormat.js";
import { Badge, Button, Card, Tag, Text } from "@mattbutlerengineering/rialto";
import type { Guest } from "@mbe/types";
import { ChipBeside } from "../../resource-identity/ChipBeside.js";
import { identityProps } from "../../resource-identity/identity-props.js";
import styles from "../../pages/GuestsPage.module.css";

/* ── Props ─────────────────────────────────── */

export interface GuestTableProps {
  guests: Guest[];
  selectedGuestId: string | null;
  onRowClick: (guestId: string) => void;
  /** The rows are being replaced (a page turn in flight). */
  isBusy?: boolean;
}

/* ── Helpers ────────────────────────────────── */

function formatDate(isoString: string | null, fmt: VenueFormat, t: TFunction): string {
  if (!isoString) return t("guests.table.never");
  return fmt.formatInstant(isoString, { year: "numeric", month: "numeric", day: "numeric" });
}

/* ── Mobile guest card ──────────────────────── */

const MobileGuestCard = memo(function MobileGuestCard({
  guest,
  onRowClick,
}: {
  guest: Guest;
  onRowClick: (guestId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Button
      type="button"
      className={styles.mobileCard}
      onClick={() => onRowClick(guest.id)}
      {...identityProps("guest")}
    >
      <div className={styles.mobileCardHeader}>
        <ChipBeside resource="guest">
          <Text variant="body" color="primary" className={styles.guestName}>
            {guest.name}
          </Text>
        </ChipBeside>
        <Badge variant="neutral" size="sm">
          {t("crm.visit", { count: guest.visitCount })}
        </Badge>
      </div>
      <div className={styles.mobileCardContact}>
        {guest.email && (
          <Text variant="caption" color="secondary">
            {guest.email}
          </Text>
        )}
        {guest.phone && (
          <Text variant="caption" color="secondary">
            {guest.phone}
          </Text>
        )}
      </div>
      {guest.tags && guest.tags.length > 0 && (
        <div className={styles.tagList}>
          {guest.tags.map((tag) => (
            <Tag key={tag}>{tag}</Tag>
          ))}
        </div>
      )}
    </Button>
  );
});

/* ── Desktop guest row ──────────────────────── */

const GuestRow = memo(function GuestRow({
  guest,
  isSelected,
  onRowClick,
}: {
  guest: Guest;
  isSelected: boolean;
  onRowClick: (guestId: string) => void;
}) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const handleRowKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onRowClick(guest.id);
    }
  };

  return (
    <tr
      {...identityProps("guest")}
      className={[styles.tableRow, isSelected ? styles.tableRowActive : ""]
        .filter(Boolean)
        .join(" ")}
    >
      <td className={styles.td}>
        {/* eslint-disable-next-line mbe-local/prefer-rialto-components -- invisible full-row overlay; Rialto Button chrome would add shadows/press animation */}
        <button
          type="button"
          className={styles.rowButton}
          onClick={() => onRowClick(guest.id)}
          onKeyDown={handleRowKeyDown}
          aria-label={t("guests.table.viewDetails", { name: guest.name })}
        />
        <ChipBeside resource="guest">
          <Text variant="body" color="primary" className={styles.guestName}>
            {guest.name}
          </Text>
        </ChipBeside>
        {guest.notes && (
          <Text variant="caption" color="secondary" className={styles.guestNotes}>
            {guest.notes}
          </Text>
        )}
      </td>
      <td className={styles.td}>
        {guest.email && (
          <Text variant="caption" color="primary">
            {guest.email}
          </Text>
        )}
        {guest.phone && (
          <Text variant="caption" color="secondary">
            {guest.phone}
          </Text>
        )}
      </td>
      <td className={styles.td}>{guest.visitCount}</td>
      <td className={styles.tdMuted}>{formatDate(guest.lastVisit, fmt, t)}</td>
      <td className={styles.tdTags}>
        <div className={styles.tagList}>
          {guest.tags?.map((tag) => (
            <Tag key={tag}>{tag}</Tag>
          ))}
        </div>
      </td>
    </tr>
  );
});

/* ── GuestTable ─────────────────────────────── */

export function GuestTable({ guests, selectedGuestId, onRowClick, isBusy }: GuestTableProps) {
  const { t } = useTranslation();
  const handleRowClick = useCallback((guestId: string) => onRowClick(guestId), [onRowClick]);

  return (
    <>
      {/* Desktop table */}
      <Card className={styles.desktopTable}>
        <div className={styles.tableWrapper}>
          {/* eslint-disable mbe-local/prefer-rialto-components -- HTML table elements are correct here; Rialto Table has a different API */}
          <table className={styles.table} aria-busy={isBusy || undefined}>
            <thead className={styles.thead}>
              <tr>
                <th className={styles.th}>{t("guests.table.guest")}</th>
                <th className={styles.th}>{t("guests.table.contact")}</th>
                <th className={styles.th}>{t("guests.table.visits")}</th>
                <th className={styles.th}>{t("guests.table.lastVisit")}</th>
                <th className={styles.th}>{t("guests.table.tags")}</th>
              </tr>
            </thead>
            <tbody className={styles.tbody}>
              {guests.map((guest) => (
                <GuestRow
                  key={guest.id}
                  guest={guest}
                  isSelected={selectedGuestId === guest.id}
                  onRowClick={handleRowClick}
                />
              ))}
            </tbody>
          </table>
          {/* eslint-enable mbe-local/prefer-rialto-components */}
        </div>
      </Card>

      {/* Mobile cards */}
      <div className={styles.mobileCards} aria-busy={isBusy || undefined}>
        {guests.map((guest) => (
          <MobileGuestCard key={guest.id} guest={guest} onRowClick={handleRowClick} />
        ))}
      </div>
    </>
  );
}

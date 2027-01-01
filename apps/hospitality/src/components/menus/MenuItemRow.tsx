import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DragEvent } from "react";
import type { MenuItem } from "@mbe/types";
import { Badge, Button, IconButton, Input, Text, Toggle } from "@mattbutlerengineering/rialto";
import { PriceInput } from "./PriceInput.js";
import styles from "./MenuItemRow.module.css";

export interface ItemDraft {
  name: string;
  description: string | null;
  priceCents: number;
}

interface MenuItemRowProps {
  item: MenuItem;
  index: number;
  count: number;
  currencyCode: string;
  /** Cents in the venue's currency, already localized. */
  formatMoney: (cents: number) => string;
  onToggleSoldOut: (item: MenuItem, soldOut: boolean) => void;
  onMove: (item: MenuItem, delta: -1 | 1) => void;
  /** Only what the edit changed, so a colleague's change to the rest stays. */
  onSave: (item: MenuItem, changes: Partial<ItemDraft>) => Promise<boolean>;
  onDelete: (item: MenuItem) => void;
  handleProps: {
    draggable: true;
    onDragStart: (event: DragEvent) => void;
    onDragEnd: () => void;
  };
  rowProps: { onDragOver: (event: DragEvent) => void; onDrop: (event: DragEvent) => void };
}

export function MenuItemRow({
  item,
  index,
  count,
  currencyCode,
  formatMoney,
  onToggleSoldOut,
  onMove,
  onSave,
  onDelete,
  handleProps,
  rowProps,
}: MenuItemRowProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  // The dish as it was when Edit was pressed: the live one may change under an open edit.
  const [original, setOriginal] = useState(item);
  const [name, setName] = useState(item.name);
  const [description, setDescription] = useState(item.description ?? "");
  const [priceCents, setPriceCents] = useState<number | null>(item.priceCents);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const soldOut = item.status === "SOLD_OUT";
  const hidden = item.status === "HIDDEN";
  const switchRef = useRef<HTMLInputElement>(null);
  const showingRef = useRef(false);

  // "Show to guests" goes away once pressed, so focus moves to the switch in its place.
  useEffect(() => {
    if (hidden || !showingRef.current) return;
    showingRef.current = false;
    switchRef.current?.focus();
  }, [hidden]);

  const startEdit = () => {
    setOriginal(item);
    setName(item.name);
    setDescription(item.description ?? "");
    setPriceCents(item.priceCents);
    setEditing(true);
  };

  const canSave = name.trim().length > 0 && priceCents !== null;

  if (editing) {
    return (
      <li className={styles.row} {...rowProps}>
        <form
          className={styles.editForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave || priceCents === null || saving || savingRef.current) return;
            const nextDescription = description.trim() || null;
            const changes: Partial<ItemDraft> = {
              ...(name.trim() !== original.name && { name: name.trim() }),
              ...(nextDescription !== (original.description || null) && {
                description: nextDescription,
              }),
              ...(priceCents !== original.priceCents && { priceCents }),
            };
            if (Object.keys(changes).length === 0) {
              setEditing(false);
              return;
            }
            savingRef.current = true;
            setSaving(true);
            void onSave(item, changes)
              .then((ok) => {
                if (ok) setEditing(false);
              })
              .finally(() => {
                savingRef.current = false;
                setSaving(false);
              });
          }}
        >
          <Input
            label={t("menus.editor.itemName")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Input
            label={t("menus.editor.itemDescription")}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <PriceInput
            label={t("menus.editor.price", { currency: currencyCode })}
            valueCents={original.priceCents}
            currency={currencyCode}
            onChange={setPriceCents}
          />
          <div className={styles.actions}>
            <Button type="submit" variant="primary" size="sm" disabled={!canSave || saving}>
              {t("menus.editor.saveItem")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              {t("menus.form.cancel")}
            </Button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className={styles.row} {...rowProps}>
      <Text
        as="span"
        className={styles.grip}
        role="img"
        aria-label={t("menus.editor.dragAria", { name: item.name })}
        {...handleProps}
      >
        ⠿
      </Text>
      <div className={styles.body}>
        <Text variant="body" color="primary">
          {item.name}
        </Text>
        {item.description && (
          <Text variant="caption" color="secondary">
            {item.description}
          </Text>
        )}
      </div>
      <Text variant="body" color="primary" className={styles.price}>
        {formatMoney(item.priceCents)}
      </Text>
      {soldOut && (
        <Badge variant="warning" size="sm">
          {t("menus.editor.soldOut")}
        </Badge>
      )}
      {/* The switch would publish a hidden dish either way, so it is left out (#14824). */}
      {hidden ? (
        <>
          <Badge size="sm">{t("menus.editor.hidden")}</Badge>
          <Button
            variant="secondary"
            size="sm"
            aria-label={t("menus.editor.showAria", { name: item.name })}
            onClick={() => {
              showingRef.current = true;
              onToggleSoldOut(item, false);
            }}
          >
            {t("menus.editor.show")}
          </Button>
        </>
      ) : (
        <Toggle
          ref={switchRef}
          label={t("menus.editor.soldOut")}
          aria-label={t("menus.editor.soldOutAria", { name: item.name })}
          checked={soldOut}
          onCheckedChange={(next) => onToggleSoldOut(item, next)}
        />
      )}
      <div className={styles.actions}>
        <IconButton
          icon={
            <Text as="span" aria-hidden="true">
              ↑
            </Text>
          }
          aria-label={t("menus.editor.moveUpAria", { name: item.name })}
          variant="ghost"
          size="sm"
          disabled={index === 0}
          onClick={() => onMove(item, -1)}
        />
        <IconButton
          icon={
            <Text as="span" aria-hidden="true">
              ↓
            </Text>
          }
          aria-label={t("menus.editor.moveDownAria", { name: item.name })}
          variant="ghost"
          size="sm"
          disabled={index === count - 1}
          onClick={() => onMove(item, 1)}
        />
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("menus.editor.editAria", { name: item.name })}
          onClick={startEdit}
        >
          {t("menus.editor.edit")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("menus.editor.deleteItemAria", { name: item.name })}
          onClick={() => onDelete(item)}
        >
          {t("menus.list.delete")}
        </Button>
      </div>
    </li>
  );
}

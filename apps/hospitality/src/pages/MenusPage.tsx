import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { slugify, type Menu, type MenuStatus } from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Select,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { useRecordCrumb } from "../components/availability/record-crumb.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { MenuEditor, SLUG_PATTERN } from "../components/menus/MenuEditor.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { blocksPage } from "../lib/blocks-page.js";
import { appUrl } from "../lib/host-brand.js";
import { useCreateMenu, useDeleteMenu, useMenu, useMenus } from "../hooks/useMenus.js";
import { useUnsavedChanges } from "../hooks/useUnsavedChanges.js";
import { CreateEntryDialog } from "../components/CreateEntryDialog.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import styles from "./MenusPage.module.css";

const STATUS_VARIANT = { DRAFT: "neutral", ACTIVE: "success", INACTIVE: "warning" } as const;

interface Failure {
  title: string;
  detail: string;
  raw?: string;
}

export function MenusPage() {
  const { t } = useTranslation();
  const { menuId } = useParams<{ menuId: string }>();
  const { selectedVenueId, selectedVenue } = useVenue();
  const fmt = useVenueFormat({
    ianaTimezone: selectedVenue?.ianaTimezone ?? "UTC",
    currencyCode: selectedVenue?.currencyCode ?? "USD",
  });
  const { data: menus = [], isLoading, error, refetch } = useMenus({ venueId: selectedVenueId });
  // The editor below reads the same query.
  const { data: menuData, error: menuError } = useMenu({ venueId: selectedVenueId, menuId });
  const openMenu = blocksPage(menuError, menuData) ? undefined : menuData;
  const createMenu = useCreateMenu();
  const deleteMenu = useDeleteMenu();

  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [toDelete, setToDelete] = useState<Menu | null>(null);
  const [prevVenueId, setPrevVenueId] = useState(selectedVenueId);
  const currentVenueIdRef = useRef(selectedVenueId);
  const creatingRef = useRef(false);
  const deletingRef = useRef(false);
  useEffect(() => {
    currentVenueIdRef.current = selectedVenueId;
  }, [selectedVenueId]);
  if (prevVenueId !== selectedVenueId) {
    setPrevVenueId(selectedVenueId);
    setCreating(false);
    setToDelete(null);
    setFailure(null);
  }

  useRecordCrumb(openMenu?.name ?? null);

  const loadFailure = error ? describeApiError(error) : null;

  const fail = (err: unknown, slugConflictable = false) => {
    const description = describeApiError(err);
    const slugTaken =
      slugConflictable && err instanceof ApiClientError && err.problemDetails.status === 409;
    setFailure({
      title: t("menus.saveFailed"),
      detail: slugTaken ? t("menus.form.slugTaken") : description.detail,
      raw: description.raw,
    });
  };

  return (
    <>
      <PageHeader
        title={openMenu?.name ?? t("menus.title")}
        description={menuId ? undefined : t("menus.description")}
        aside={
          menuId ? (
            openMenu && (
              <div className={styles.menuState}>
                <Badge variant={STATUS_VARIANT[openMenu.status]} size="sm">
                  {t(`menus.status.${openMenu.status}`)}
                </Badge>
                {openMenu.status === "ACTIVE" && selectedVenue?.slug && (
                  <a
                    className={styles.guestLink}
                    href={appUrl(`/menu/${selectedVenue.slug}/${openMenu.slug}`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t("menus.viewAsGuestLabel")}
                  >
                    {t("menus.viewAsGuest")}
                  </a>
                )}
              </div>
            )
          ) : (
            <Button
              variant="primary"
              onClick={() => setCreating(true)}
              disabled={!selectedVenueId || creating}
            >
              {t("menus.newButton")}
            </Button>
          )
        }
      />

      <PageBody data-testid="primary-content">
        {failure && (
          <ErrorRetryBanner title={failure.title} error={failure.detail} details={failure.raw} />
        )}

        {menuId && selectedVenueId && (
          <MenuEditor
            venueId={selectedVenueId}
            menuId={menuId}
            venueSlug={selectedVenue?.slug ?? ""}
            currencyCode={selectedVenue?.currencyCode ?? "USD"}
            formatMoney={fmt.formatMoney}
          />
        )}

        {!menuId && (
          <>
            {selectedVenueId && (
              <NewMenuForm
                key={selectedVenueId}
                open={creating}
                isSubmitting={createMenu.isPending}
                onCancel={() => setCreating(false)}
                onCreate={async (data) => {
                  if (creatingRef.current) return;
                  creatingRef.current = true;
                  const requestVenueId = selectedVenueId;
                  setFailure(null);
                  try {
                    await createMenu.mutateAsync({ venueId: requestVenueId, data });
                    if (currentVenueIdRef.current === requestVenueId) setCreating(false);
                  } catch (err) {
                    if (currentVenueIdRef.current === requestVenueId) fail(err, true);
                  } finally {
                    creatingRef.current = false;
                  }
                }}
              />
            )}

            {loadFailure && (
              <ErrorRetryBanner
                title={t("menus.loadFailed")}
                error={loadFailure.detail}
                details={loadFailure.raw}
                onRetry={() => void refetch()}
              />
            )}

            {isLoading && (
              <SkeletonGroup>
                <Skeleton variant="card" width="100%" height={72} />
              </SkeletonGroup>
            )}

            {!isLoading && !error && menus.length === 0 && !creating && (
              <EmptyState
                illustration="menus"
                heading={t("menus.emptyHeading")}
                description={t("menus.emptyDescription")}
              />
            )}

            {menus.length > 0 && (
              <ul className={styles.list}>
                {menus.map((menu) => (
                  <li key={menu.id} className={styles.menuRow}>
                    <div className={styles.menuName}>
                      <Text variant="body" color="primary">
                        {menu.name}
                      </Text>
                      <Text variant="caption" color="secondary">
                        {t("menus.list.slugLabel", { slug: menu.slug })}
                      </Text>
                    </div>
                    <Badge variant={STATUS_VARIANT[menu.status]} size="sm">
                      {t(`menus.status.${menu.status}`)}
                    </Badge>
                    <div className={styles.actions}>
                      <Link
                        to={`/menus/${menu.id}`}
                        aria-label={t("menus.list.openAria", { name: menu.name })}
                      >
                        {t("menus.list.open")}
                      </Link>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("menus.list.deleteAria", { name: menu.name })}
                        onClick={() => setToDelete(menu)}
                      >
                        {t("menus.list.delete")}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </PageBody>

      <ConfirmDialog
        open={toDelete !== null}
        variant="destructive"
        title={t("menus.deleteConfirm.title", { name: toDelete?.name ?? "" })}
        description={t("menus.deleteConfirm.description")}
        confirmLabel={t("menus.deleteConfirm.confirm")}
        cancelLabel={t("menus.deleteConfirm.cancel")}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (deletingRef.current) return;
          const target = toDelete;
          if (!target || !selectedVenueId) return;
          deletingRef.current = true;
          const requestVenueId = selectedVenueId;
          setToDelete(null);
          setFailure(null);
          try {
            await deleteMenu.mutateAsync({ venueId: requestVenueId, menuId: target.id });
          } catch (err) {
            if (currentVenueIdRef.current === requestVenueId) fail(err);
          } finally {
            deletingRef.current = false;
          }
        }}
      />
    </>
  );
}

/* ── Create form ─────────────────────────────── */

function NewMenuForm(props: {
  open: boolean;
  isSubmitting: boolean;
  onCancel: () => void;
  onCreate: (data: { name: string; slug: string; status: MenuStatus }) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [status, setStatus] = useState<MenuStatus>("DRAFT");
  const effectiveSlug = slugEdited ? slug : slugify(name);
  const slugValid = SLUG_PATTERN.test(effectiveSlug);
  const canCreate = name.trim().length > 0 && slugValid;
  const hasUnsavedChanges = useUnsavedChanges({ name, slug, slugEdited, status }, props.open);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (wasOpen !== props.open) {
    setWasOpen(props.open);
    if (!props.open) {
      setName("");
      setSlug("");
      setSlugEdited(false);
      setStatus("DRAFT");
    }
  }

  const closeAndReset = () => {
    if (props.isSubmitting) return;
    setName("");
    setSlug("");
    setSlugEdited(false);
    setStatus("DRAFT");
    props.onCancel();
  };

  return (
    <CreateEntryDialog
      open={props.open}
      onClose={closeAndReset}
      title={t("menus.newButton")}
      hasUnsavedChanges={hasUnsavedChanges}
      pending={props.isSubmitting}
      submitLabel={t("menus.form.create")}
      cancelLabel={t("menus.form.cancel")}
      submitDisabled={!canCreate}
      onSubmit={() => {
        if (canCreate && !props.isSubmitting) {
          void props.onCreate({ name: name.trim(), slug: effectiveSlug, status });
        }
      }}
    >
      <Stack gap="md">
        <Input
          label={t("menus.form.name")}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Input
          label={t("menus.form.slug")}
          value={effectiveSlug}
          error={effectiveSlug !== "" && !slugValid}
          hint={
            effectiveSlug === "" || slugValid
              ? t("menus.form.slugHint")
              : t("menus.form.slugInvalid")
          }
          onChange={(event) => {
            setSlug(event.target.value);
            setSlugEdited(true);
          }}
        />
        <Select
          label={t("menus.status.label")}
          value={status}
          options={(["DRAFT", "ACTIVE", "INACTIVE"] as const).map((value) => ({
            value,
            label: t(`menus.status.${value}`),
          }))}
          onChange={(value) => setStatus(value as MenuStatus)}
        />
      </Stack>
    </CreateEntryDialog>
  );
}

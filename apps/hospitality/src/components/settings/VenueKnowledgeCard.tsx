import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Select,
  Stack,
  Text,
  TextArea,
  Toggle,
} from "@mattbutlerengineering/rialto";
import type {
  VenueKnowledgeAudience,
  VenueKnowledgeCategory,
  VenueKnowledgeEntry,
} from "@mbe/api-client";
import { useVenue } from "../../contexts/VenueContext.js";
import {
  useCreateVenueKnowledgeEntry,
  useDeleteVenueKnowledgeEntry,
  useUpdateVenueKnowledgeEntry,
  useVenueKnowledgeEntries,
} from "../../hooks/useVenueKnowledge.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./VenueKnowledgeCard.module.css";

interface EntryDraft {
  title: string;
  content: string;
  category: VenueKnowledgeCategory;
  audience: VenueKnowledgeAudience;
  pinned: boolean;
}

const EMPTY_DRAFT: EntryDraft = {
  title: "",
  content: "",
  category: "policy",
  audience: "staff_only",
  pinned: false,
};

function categoryOptions(t: TFunction) {
  return [
    { value: "policy", label: t("settings.knowledge.categories.policy") },
    { value: "faq", label: t("settings.knowledge.categories.faq") },
    { value: "menu_note", label: t("settings.knowledge.categories.menu_note") },
    { value: "playbook", label: t("settings.knowledge.categories.playbook") },
  ];
}

function audienceOptions(t: TFunction) {
  return [
    { value: "guest_public", label: t("settings.knowledge.audiences.guest_public") },
    { value: "staff_only", label: t("settings.knowledge.audiences.staff_only") },
  ];
}

export function VenueKnowledgeCard() {
  const { selectedVenueId } = useVenue();
  if (!selectedVenueId) return null;
  // Keyed so a draft never carries over to another venue.
  return <VenueKnowledgeForm key={selectedVenueId} venueId={selectedVenueId} />;
}

function VenueKnowledgeForm({ venueId }: { venueId: string }) {
  const { t } = useTranslation();
  const knowledge = useVenueKnowledgeEntries({ venueId });
  const entries = knowledge.data ?? [];
  const loadFailure =
    knowledge.error && !knowledge.data ? describeApiError(knowledge.error, t) : null;
  const createEntry = useCreateVenueKnowledgeEntry();
  const updateEntry = useUpdateVenueKnowledgeEntry();
  const deleteEntry = useDeleteVenueKnowledgeEntry();

  const [draft, setDraft] = useState<EntryDraft>(EMPTY_DRAFT);
  const [editing, setEditing] = useState<{ id: string; draft: EntryDraft } | null>(null);
  const editDraft = editing?.draft ?? EMPTY_DRAFT;
  const setEditDraft = (change: (draft: EntryDraft) => EntryDraft) =>
    setEditing((current) => current && { ...current, draft: change(current.draft) });
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const categories = categoryOptions(t);
  const audiences = audienceOptions(t);

  const handleAdd = async () => {
    const title = draft.title.trim();
    const content = draft.content.trim();
    if (!title || !content) return;
    setError(null);
    try {
      await createEntry.mutateAsync({
        venueId,
        title,
        content,
        category: draft.category,
        audience: draft.audience,
        pinned: draft.pinned,
      });
      // Anything typed while it was being added is kept (#14951).
      setDraft((current) => (current === draft ? EMPTY_DRAFT : current));
    } catch (err) {
      setError(describeApiError(err, t).detail);
    }
  };

  const handleStartEdit = (entry: VenueKnowledgeEntry) => {
    setEditing({
      id: entry.id,
      draft: {
        title: entry.title,
        content: entry.content,
        category: entry.category,
        audience: entry.audience,
        pinned: entry.pinned,
      },
    });
  };

  const handleSaveEdit = async () => {
    const title = editDraft.title.trim();
    const content = editDraft.content.trim();
    if (!editing || !title || !content) return;
    setRowError(null);
    try {
      await updateEntry.mutateAsync({
        venueId,
        id: editing.id,
        data: {
          title,
          content,
          category: editDraft.category,
          audience: editDraft.audience,
          pinned: editDraft.pinned,
        },
      });
      // Anything typed or opened while it was being saved is kept (#14951).
      setEditing((current) => (current === editing ? null : current));
    } catch (err) {
      setRowError(describeApiError(err, t).detail);
    }
  };

  const handleTogglePin = async (entry: VenueKnowledgeEntry) => {
    setRowError(null);
    try {
      await updateEntry.mutateAsync({
        venueId,
        id: entry.id,
        data: { pinned: !entry.pinned },
      });
    } catch (err) {
      setRowError(describeApiError(err, t).detail);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setPendingDeleteId(null);
    setRowError(null);
    try {
      await deleteEntry.mutateAsync({ venueId, id });
    } catch (err) {
      setRowError(describeApiError(err, t).detail);
    }
  };

  return (
    <div id="venue-knowledge">
      <Card title={t("settings.knowledge.title")}>
        <Stack gap="md">
          <Text variant="caption" color="secondary">
            {t("settings.knowledge.description")}
          </Text>

          {loadFailure ? (
            <ErrorRetryBanner
              title={t("settings.knowledge.loadError")}
              error={loadFailure.detail}
              details={loadFailure.raw}
              onRetry={() => void knowledge.refetch()}
            />
          ) : knowledge.isLoading ? null : entries.length === 0 ? (
            <EmptyState
              illustration="settings"
              size="sm"
              heading={t("settings.knowledge.empty")}
              description={t("settings.knowledge.description")}
            />
          ) : (
            <ul className={styles.list}>
              {entries.map((entry) => (
                <li key={entry.id} className={styles.item}>
                  {editing?.id === entry.id ? (
                    <Stack gap="sm">
                      <Input
                        label={t("settings.knowledge.editTitleLabel")}
                        value={editDraft.title}
                        onChange={(e) =>
                          setEditDraft((prev) => ({ ...prev, title: e.target.value }))
                        }
                      />
                      <div className={styles.fieldGrid}>
                        <Select
                          label={t("settings.knowledge.categoryLabel")}
                          options={categories}
                          value={editDraft.category}
                          onChange={(value) =>
                            setEditDraft((prev) => ({
                              ...prev,
                              category: value as VenueKnowledgeCategory,
                            }))
                          }
                        />
                        <Select
                          label={t("settings.knowledge.audienceLabel")}
                          options={audiences}
                          value={editDraft.audience}
                          onChange={(value) =>
                            setEditDraft((prev) => ({
                              ...prev,
                              audience: value as VenueKnowledgeAudience,
                            }))
                          }
                        />
                      </div>
                      <TextArea
                        label={t("settings.knowledge.editContentLabel")}
                        value={editDraft.content}
                        rows={3}
                        onChange={(e) =>
                          setEditDraft((prev) => ({ ...prev, content: e.target.value }))
                        }
                      />
                      <Toggle
                        label={t("settings.knowledge.pinToggleLabel")}
                        checked={editDraft.pinned}
                        onCheckedChange={(checked) =>
                          setEditDraft((prev) => ({ ...prev, pinned: checked }))
                        }
                      />
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={
                            updateEntry.isPending ||
                            !editDraft.title.trim() ||
                            !editDraft.content.trim()
                          }
                          onClick={handleSaveEdit}
                        >
                          {t("settings.knowledge.save")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                          {t("settings.knowledge.cancel")}
                        </Button>
                      </div>
                    </Stack>
                  ) : (
                    <>
                      <div className={styles.itemHeader}>
                        <Text variant="label">{entry.title}</Text>
                        <div className={styles.badges}>
                          <Badge
                            size="sm"
                            variant={entry.audience === "guest_public" ? "accent" : "neutral"}
                          >
                            {t(`settings.knowledge.audiences.${entry.audience}`)}
                          </Badge>
                          <Badge size="sm" variant="neutral">
                            {t(`settings.knowledge.categories.${entry.category}`)}
                          </Badge>
                          {entry.pinned && (
                            <Badge size="sm" variant="success">
                              {t("settings.knowledge.pinnedBadge")}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <Text variant="body">{entry.content}</Text>
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={updateEntry.isPending}
                          onClick={() => handleTogglePin(entry)}
                        >
                          {entry.pinned
                            ? t("settings.knowledge.unpin")
                            : t("settings.knowledge.pin")}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleStartEdit(entry)}
                        >
                          {t("settings.knowledge.edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setPendingDeleteId(entry.id)}
                        >
                          {t("settings.knowledge.delete")}
                        </Button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}

          {rowError && (
            <Text role="alert" className={styles.error}>
              {rowError}
            </Text>
          )}

          <Stack gap="sm">
            <Input
              label={t("settings.knowledge.titleLabel")}
              value={draft.title}
              onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
            />
            <div className={styles.fieldGrid}>
              <Select
                label={t("settings.knowledge.categoryLabel")}
                options={categories}
                value={draft.category}
                onChange={(value) =>
                  setDraft((prev) => ({ ...prev, category: value as VenueKnowledgeCategory }))
                }
              />
              <Select
                label={t("settings.knowledge.audienceLabel")}
                options={audiences}
                value={draft.audience}
                onChange={(value) =>
                  setDraft((prev) => ({ ...prev, audience: value as VenueKnowledgeAudience }))
                }
              />
            </div>
            <TextArea
              label={t("settings.knowledge.contentLabel")}
              value={draft.content}
              rows={3}
              onChange={(e) => setDraft((prev) => ({ ...prev, content: e.target.value }))}
            />
            <Toggle
              label={t("settings.knowledge.pinToggleLabel")}
              checked={draft.pinned}
              onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, pinned: checked }))}
            />
            {error && (
              <Text role="alert" className={styles.error}>
                {error}
              </Text>
            )}
            <Button
              variant="secondary"
              disabled={createEntry.isPending || !draft.title.trim() || !draft.content.trim()}
              onClick={handleAdd}
            >
              {t("settings.knowledge.add")}
            </Button>
          </Stack>
        </Stack>
      </Card>

      {pendingDeleteId && (
        <ConfirmDialog
          open
          title={t("settings.knowledge.deleteTitle")}
          description={t("settings.knowledge.deleteDescription")}
          confirmLabel={t("settings.knowledge.delete")}
          cancelLabel={t("settings.knowledge.cancel")}
          variant="destructive"
          onConfirm={handleConfirmDelete}
          onCancel={() => setPendingDeleteId(null)}
        />
      )}
    </div>
  );
}

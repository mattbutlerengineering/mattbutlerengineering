import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { useVenue } from "../../contexts/VenueContext.js";
import {
  useAgentMemoryNotes,
  useCreateAgentMemoryNote,
  useDeleteAgentMemoryNote,
  useUpdateAgentMemoryNote,
} from "../../hooks/useAgentMemory.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./AgentMemoryCard.module.css";

export function AgentMemoryCard() {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const notesQuery = useAgentMemoryNotes({ venueId: selectedVenueId });
  const notes = notesQuery.data ?? [];
  const loadFailure =
    notesQuery.error && !notesQuery.data ? describeApiError(notesQuery.error, t) : null;
  const createNote = useCreateAgentMemoryNote();
  const updateNote = useUpdateAgentMemoryNote();
  const deleteNote = useDeleteAgentMemoryNote();

  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  // Also a save that fails after a venue switch stays with the venue it was for.
  const [failed, setFailed] = useState<{ venueId: string; message: string } | null>(null);
  const error = failed?.venueId === selectedVenueId ? failed.message : null;
  const addingRef = useRef(false);
  const savingEditRef = useRef(false);
  const deletingRef = useRef(false);

  const [seededVenueId, setSeededVenueId] = useState(selectedVenueId);
  if (selectedVenueId !== seededVenueId) {
    setSeededVenueId(selectedVenueId);
    setDraft("");
    setEditing(null);
    setPendingDeleteId(null);
    setFailed(null);
  }

  if (!selectedVenueId) return null;

  const handleAdd = async () => {
    if (addingRef.current) return;
    const content = draft.trim();
    if (!content) return;
    addingRef.current = true;
    setFailed(null);
    try {
      await createNote.mutateAsync({ venueId: selectedVenueId, content });
      // Anything typed while it was being saved is kept.
      setDraft((current) => (current === draft ? "" : current));
    } catch (err) {
      setFailed({ venueId: selectedVenueId, message: describeApiError(err, t).detail });
    } finally {
      addingRef.current = false;
    }
  };

  const handleSaveEdit = async () => {
    if (savingEditRef.current) return;
    const content = editing?.text.trim();
    if (!editing || !content) return;
    savingEditRef.current = true;
    setFailed(null);
    try {
      await updateNote.mutateAsync({ venueId: selectedVenueId, id: editing.id, content });
      // Anything typed or opened while it was being saved is kept.
      setEditing((current) => (current === editing ? null : current));
    } catch (err) {
      setFailed({ venueId: selectedVenueId, message: describeApiError(err, t).detail });
    } finally {
      savingEditRef.current = false;
    }
  };

  const handleConfirmDelete = async () => {
    if (deletingRef.current || !pendingDeleteId) return;
    const id = pendingDeleteId;
    deletingRef.current = true;
    setPendingDeleteId(null);
    setFailed(null);
    try {
      await deleteNote.mutateAsync({ venueId: selectedVenueId, id });
    } catch (err) {
      setFailed({ venueId: selectedVenueId, message: describeApiError(err, t).detail });
    } finally {
      deletingRef.current = false;
    }
  };

  return (
    <div id="chat-memory" tabIndex={-1}>
      <Card title={t("settings.memory.title")}>
        <Stack gap="md">
          <Text variant="caption" color="secondary">
            {t("settings.memory.description")}
          </Text>

          {loadFailure ? (
            <ErrorRetryBanner
              title={t("settings.memory.loadError")}
              error={loadFailure.detail}
              details={loadFailure.raw}
              onRetry={() => void notesQuery.refetch()}
            />
          ) : notesQuery.isLoading ? null : notes.length === 0 ? (
            <EmptyState
              illustration="settings"
              size="sm"
              heading={t("settings.memory.empty")}
              description={t("settings.memory.description")}
            />
          ) : (
            <ul className={styles.list}>
              {notes.map((note) => (
                <li key={note.id} className={styles.item}>
                  {editing?.id === note.id ? (
                    <Stack gap="xs">
                      <Input
                        label={t("settings.memory.editLabel")}
                        value={editing.text}
                        onChange={(e) => setEditing({ id: note.id, text: e.target.value })}
                      />
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={updateNote.isPending || !editing.text.trim()}
                          onClick={handleSaveEdit}
                        >
                          {t("settings.memory.save")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                          {t("settings.memory.cancel")}
                        </Button>
                      </div>
                    </Stack>
                  ) : (
                    <>
                      <Text variant="body">{note.content}</Text>
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setEditing({ id: note.id, text: note.content })}
                        >
                          {t("settings.memory.edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setPendingDeleteId(note.id)}
                        >
                          {t("settings.memory.delete")}
                        </Button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}

          <Stack gap="xs">
            <Input
              label={t("settings.memory.addLabel")}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            {error && (
              <Text role="alert" className={styles.error}>
                {error}
              </Text>
            )}
            <Button
              variant="secondary"
              disabled={createNote.isPending || !draft.trim()}
              onClick={handleAdd}
            >
              {t("settings.memory.add")}
            </Button>
          </Stack>
        </Stack>
      </Card>

      {pendingDeleteId && (
        <ConfirmDialog
          open
          title={t("settings.memory.deleteTitle")}
          description={t("settings.memory.deleteDescription")}
          confirmLabel={t("settings.memory.delete")}
          cancelLabel={t("settings.memory.cancel")}
          variant="destructive"
          onConfirm={handleConfirmDelete}
          onCancel={() => setPendingDeleteId(null)}
        />
      )}
    </div>
  );
}

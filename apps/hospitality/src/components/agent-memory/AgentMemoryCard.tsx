import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Card, ConfirmDialog, Input, Stack, Text } from "@mattbutlerengineering/rialto";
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const addingRef = useRef(false);
  const savingEditRef = useRef(false);
  const deletingRef = useRef(false);

  const [seededVenueId, setSeededVenueId] = useState(selectedVenueId);
  if (selectedVenueId !== seededVenueId) {
    setSeededVenueId(selectedVenueId);
    setDraft("");
    setEditingId(null);
    setEditingText("");
    setPendingDeleteId(null);
    setError(null);
  }

  if (!selectedVenueId) return null;

  const handleAdd = async () => {
    if (addingRef.current) return;
    const content = draft.trim();
    if (!content) return;
    addingRef.current = true;
    setError(null);
    try {
      await createNote.mutateAsync({ venueId: selectedVenueId, content });
      setDraft("");
    } catch (err) {
      setError(describeApiError(err, t).detail);
    } finally {
      addingRef.current = false;
    }
  };

  const handleSaveEdit = async () => {
    if (savingEditRef.current) return;
    const content = editingText.trim();
    if (!editingId || !content) return;
    savingEditRef.current = true;
    setError(null);
    try {
      await updateNote.mutateAsync({ venueId: selectedVenueId, id: editingId, content });
      setEditingId(null);
      setEditingText("");
    } catch (err) {
      setError(describeApiError(err, t).detail);
    } finally {
      savingEditRef.current = false;
    }
  };

  const handleConfirmDelete = async () => {
    if (deletingRef.current || !pendingDeleteId) return;
    const id = pendingDeleteId;
    deletingRef.current = true;
    setPendingDeleteId(null);
    setError(null);
    try {
      await deleteNote.mutateAsync({ venueId: selectedVenueId, id });
    } catch (err) {
      setError(describeApiError(err, t).detail);
    } finally {
      deletingRef.current = false;
    }
  };

  return (
    <div id="chat-memory">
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
            <Text variant="caption" color="secondary">
              {t("settings.memory.empty")}
            </Text>
          ) : (
            <ul className={styles.list}>
              {notes.map((note) => (
                <li key={note.id} className={styles.item}>
                  {editingId === note.id ? (
                    <Stack gap="xs">
                      <Input
                        label={t("settings.memory.editLabel")}
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                      />
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={updateNote.isPending || !editingText.trim()}
                          onClick={handleSaveEdit}
                        >
                          {t("settings.memory.save")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingId(null);
                            setEditingText("");
                          }}
                        >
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
                          onClick={() => {
                            setEditingId(note.id);
                            setEditingText(note.content);
                          }}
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

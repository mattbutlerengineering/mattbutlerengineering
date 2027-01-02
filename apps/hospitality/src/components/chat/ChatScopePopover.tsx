import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, EmptyState, Text, useToast } from "@mattbutlerengineering/rialto";
import type { AgentAutonomyLevel, AgentAutonomyTaskType, AgentMemoryNote } from "@mbe/api-client";
import { useVenue } from "../../contexts/VenueContext.js";
import { useAgentAutonomy } from "../../hooks/useAgentAutonomy.js";
import {
  useAgentMemoryNotes,
  useCreateAgentMemoryNote,
  useDeleteAgentMemoryNote,
} from "../../hooks/useAgentMemory.js";
import { UNDO_TOAST_MS } from "../../hooks/useAvailabilityUndo.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import styles from "./ChatScopePopover.module.css";

const TASK_TYPES: readonly AgentAutonomyTaskType[] = [
  "reservations",
  "availability",
  "menus",
  "guests",
  "settings",
];

const DEFAULT_LEVEL: AgentAutonomyLevel = "confirm";

export interface ChatScopePopoverProps {
  /** Called when staff click a deep link (e.g. `/settings#chat-autonomy` or `/settings#chat-memory`). */
  onOpenSettings: (hash: "#chat-autonomy" | "#chat-memory") => void;
}

/**
 * In-chat transparency panel displaying active domain autonomy modes and active venue
 * memory notes with inline remove and deep links to Settings (#13632).
 */
export function ChatScopePopover({ onOpenSettings }: ChatScopePopoverProps) {
  const { t } = useTranslation();
  const { selectedVenueId } = useVenue();
  const autonomyQuery = useAgentAutonomy({ venueId: selectedVenueId });
  const settings = autonomyQuery.data;
  const levelsFailure =
    autonomyQuery.error && !settings ? describeApiError(autonomyQuery.error, t) : null;
  const notesQuery = useAgentMemoryNotes({ venueId: selectedVenueId });
  const notes = notesQuery.data ?? [];
  const loadFailure =
    notesQuery.error && !notesQuery.data ? describeApiError(notesQuery.error, t) : null;
  const deleteNote = useDeleteAgentMemoryNote();
  const createNote = useCreateAgentMemoryNote();
  const { toast } = useToast();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete({ id, content }: AgentMemoryNote) {
    if (!selectedVenueId) return;
    setDeleteError(null);
    try {
      await deleteNote.mutateAsync({ venueId: selectedVenueId, id });
      const putBack = async () => {
        try {
          await createNote.mutateAsync({ venueId: selectedVenueId, content });
        } catch {
          toast({ title: t("chat.scope.undoFailed"), description: content, variant: "error" });
        }
      };
      toast({
        title: t("chat.scope.noteDeleted"),
        duration: UNDO_TOAST_MS,
        action: { label: t("chat.scope.undoDelete"), onClick: () => void putBack() },
      });
    } catch (err) {
      setDeleteError(describeApiError(err, t).detail);
    }
  }

  return (
    <div className={styles.root}>
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <Text variant="label">{t("chat.scope.autonomyTitle")}</Text>
          <Button size="sm" variant="ghost" onClick={() => onOpenSettings("#chat-autonomy")}>
            {t("chat.scope.manage")}
          </Button>
        </div>
        {levelsFailure && (
          <ErrorRetryBanner
            title={t("settings.autonomy.loadError")}
            error={levelsFailure.detail}
            details={levelsFailure.raw}
            onRetry={() => void autonomyQuery.refetch()}
          />
        )}
        <ul className={styles.list}>
          {(settings ? TASK_TYPES : []).map((taskType) => {
            const level = settings?.[taskType] ?? DEFAULT_LEVEL;
            return (
              <li key={taskType} className={styles.autonomyRow}>
                <Text variant="caption" color="secondary">
                  {t(`settings.autonomy.tasks.${taskType}.label`)}
                </Text>
                <Badge size="sm" variant={level === "observe" ? "success" : "neutral"}>
                  {t(`settings.autonomy.levels.${level}`)}
                </Badge>
              </li>
            );
          })}
        </ul>
      </div>

      <hr className={styles.divider} />

      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <Text variant="label">{t("chat.scope.memoryTitle")}</Text>
          <Button size="sm" variant="ghost" onClick={() => onOpenSettings("#chat-memory")}>
            {t("chat.scope.manage")}
          </Button>
        </div>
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
              <li key={note.id} className={styles.noteRow}>
                <Text variant="caption" className={styles.noteText}>
                  {note.content}
                </Text>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("chat.scope.removeNote", { note: note.content })}
                  disabled={deleteNote.isPending || !selectedVenueId}
                  onClick={() => void handleDelete(note)}
                >
                  {t("settings.memory.delete")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {deleteError && (
          <Text variant="caption" role="alert" className={styles.error}>
            {deleteError}
          </Text>
        )}
      </div>
    </div>
  );
}

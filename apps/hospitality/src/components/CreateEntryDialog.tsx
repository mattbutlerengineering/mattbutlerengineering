import { useId, type FormEvent, type ReactNode } from "react";
import { Button, Dialog, Stack } from "@mattbutlerengineering/rialto";

export interface CreateEntryDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  hasUnsavedChanges: boolean;
  pending?: boolean;
  submitLabel: string;
  cancelLabel: string;
  submitDisabled?: boolean;
  loadingText?: string;
  onSubmit: () => void | Promise<void>;
  children: ReactNode;
}

/**
 * Header-triggered create overlay for a staff list page (ADR-107).
 * Rialto Dialog owns focus, Escape, and the discard question (ADR-100).
 * Footer is Cancel then the primary submit (ADR-047).
 */
export function CreateEntryDialog({
  open,
  onClose,
  title,
  hasUnsavedChanges,
  pending = false,
  submitLabel,
  cancelLabel,
  submitDisabled = false,
  loadingText,
  onSubmit,
  children,
}: CreateEntryDialogProps) {
  const formId = useId();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || submitDisabled) return;
    void onSubmit();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      hasUnsavedChanges={hasUnsavedChanges && !pending}
      footer={
        <Stack direction="row" gap="sm" justify="end">
          <Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={submitDisabled || pending}
            isLoading={pending}
            loadingText={loadingText}
          >
            {submitLabel}
          </Button>
        </Stack>
      }
    >
      <form id={formId} noValidate aria-label={title} onSubmit={handleSubmit}>
        {children}
      </form>
    </Dialog>
  );
}

import { useLayoutEffect, useRef, useState } from "react";
import { Button, ConfirmDialog, type ButtonProps } from "@mattbutlerengineering/rialto";

export interface ConfirmButtonProps extends Omit<ButtonProps, "onClick"> {
  /** The question: the title names the thing, the description says what happens to it. */
  readonly ask: {
    readonly title: string;
    readonly description: string;
    readonly confirmLabel: string;
    readonly keepLabel: string;
  };
  readonly onConfirm: () => void;
}

/** A button whose action cannot be taken back: it asks before it acts (ADR-099). */
export function ConfirmButton({ ask, onConfirm, ...button }: ConfirmButtonProps) {
  const [asking, setAsking] = useState(false);
  const isLocked =
    button.disabled === true ||
    button["aria-disabled"] === true ||
    button["aria-disabled"] === "true";
  // The button can lock behind an open question, e.g. a booking that starts to confirm by itself.
  if (asking && isLocked) setAsking(false);

  // While it fades out the question keeps the handlers it had when open, so they read this instead.
  const canAnswerRef = useRef(false);
  useLayoutEffect(() => {
    canAnswerRef.current = asking && !isLocked;
  }, [asking, isLocked]);

  return (
    <>
      <Button {...button} onClick={() => !isLocked && setAsking(true)} />
      <ConfirmDialog
        open={asking && !isLocked}
        variant="destructive"
        title={ask.title}
        description={ask.description}
        confirmLabel={ask.confirmLabel}
        cancelLabel={ask.keepLabel}
        onConfirm={() => {
          if (!canAnswerRef.current) return;
          canAnswerRef.current = false;
          setAsking(false);
          onConfirm();
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

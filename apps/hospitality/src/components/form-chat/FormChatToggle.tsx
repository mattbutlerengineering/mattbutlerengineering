import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import type { FormChat } from "./useFormChat.js";

/** The "Fill with chat" button for a form's header. Renders nothing when the chat is unavailable. */
export function FormChatToggle({ chat }: { chat: FormChat }) {
  const { t } = useTranslation();
  const { available, open, asideReason, toggleRef, toggle } = chat;
  if (!available) return null;
  return (
    <Button
      ref={toggleRef}
      type="button"
      variant="secondary"
      size="sm"
      aria-pressed={open}
      data-testid="form-chat-toggle"
      disabled={asideReason !== undefined}
      aria-label={
        asideReason === undefined
          ? undefined
          : t("formChat.toggleUnavailable", { reason: t(`formChat.reason.${asideReason}`) })
      }
      onClick={toggle}
    >
      {t("formChat.toggle")}
    </Button>
  );
}

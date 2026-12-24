import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import { ChipBeside } from "../../resource-identity/ChipBeside.js";
import type { FormChat } from "./useFormChat.js";

/** The "Fill with chat" button for a form's header. Renders nothing when the chat is unavailable. */
export function FormChatToggle({ chat }: { chat: FormChat }) {
  const { t } = useTranslation();
  const { available, open, asideReason, toggleRef, toggle } = chat;
  if (!available) return null;
  const hardDisabled = asideReason === "ceiling";
  return (
    <Button
      ref={toggleRef}
      type="button"
      variant="secondary"
      size="sm"
      aria-pressed={open}
      data-testid="form-chat-toggle"
      disabled={hardDisabled}
      aria-label={
        hardDisabled
          ? t("formChat.toggleUnavailable", { reason: t("formChat.reason.ceiling") })
          : undefined
      }
      onClick={toggle}
    >
      <ChipBeside resource="chat" size={20}>
        {t("formChat.toggle")}
      </ChipBeside>
    </Button>
  );
}

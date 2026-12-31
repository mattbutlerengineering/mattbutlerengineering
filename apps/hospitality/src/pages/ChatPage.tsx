import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "@mbe/auth/react";
import { ChatPanel } from "@mattbutlerengineering/rialto";
import { registry } from "@mbe/rialto-catalog";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import {
  HOSPITALITY_DOMAIN_CONTEXT,
  useChatRequestContext,
  useChatSuggestions,
  useChatWelcome,
  useDescribeChatAction,
} from "../constants/copilotContext.js";
import { useChatStorageKey } from "../hooks/useChatStorageKey.js";
import { useChatRemote } from "../hooks/useChatRemote.js";
import { useChatHistoryPanel } from "../hooks/useChatHistory.js";
import { openChatNavigation } from "../constants/chatNavigationPath.js";
import { useDescribeChatDenial } from "../constants/chatDenialAction.js";
import { useDescribeChatTool } from "../constants/chatToolLabel.js";
import { resolveChatRecordRef } from "../constants/chatRecordRef.js";
import { useSetChatHighlight } from "../contexts/ChatHighlightContext.js";
import { hospitalityToolSkeleton } from "../components/chat/chatToolSkeleton.js";
import { ChatScopePopover } from "../components/chat/ChatScopePopover.js";
import { useRefreshingChatStream } from "../hooks/useRefreshingChatStream.js";
import { useChatFeedback } from "../hooks/useChatFeedback.js";
import { useChatUndo } from "../hooks/useChatUndo.js";
import { chatResourceIcon } from "../resource-identity/chat-resource-icon.js";
import { ResourceChip } from "../resource-identity/ResourceChip.js";
import { useChatHandoffPanel } from "../hooks/useChatHandoff.js";
import { OpenHandoffsBanner } from "../components/chat/OpenHandoffsBanner.js";
import { LoadingPage } from "./LoadingPage.js";
import styles from "./ChatPage.module.css";

// Standalone mode never renders ChatPanel's own close control (that's a
// Drawer-only affordance) — this route is reached via the dashboard sidebar,
// which is always visible, so there is nothing for onClose to do here.
const NOOP = () => {};

export function ChatPage() {
  const { accessToken } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [incognito, setIncognito] = useState(false);
  const requestContext = useChatRequestContext();
  const suggestions = useChatSuggestions();
  const welcome = useChatWelcome();
  const setChatHighlight = useSetChatHighlight();
  const describeAction = useDescribeChatAction();
  const describeDenial = useDescribeChatDenial();
  const describeTool = useDescribeChatTool();
  const storageKey = useChatStorageKey();
  const { history, sessionRevision, skipAutoLoad } = useChatHistoryPanel(storageKey);
  const remote = useChatRemote({ skipAutoLoad });
  const chatStream = useRefreshingChatStream();
  const sendFeedback = useChatFeedback();
  const onUndo = useChatUndo();
  const { handoffDraft, onHandoff } = useChatHandoffPanel();

  const getAccessToken = useCallback(() => accessToken, [accessToken]);
  const handleManageMemory = useCallback(() => navigate("/settings#chat-memory"), [navigate]);
  const handleOpenSettings = useCallback(
    (hash: "#chat-autonomy" | "#chat-memory") => navigate(`/settings${hash}`),
    [navigate]
  );
  const onChatNavigate = useCallback(
    (target: Parameters<typeof openChatNavigation>[0]) => openChatNavigation(target, navigate),
    [navigate]
  );
  const agentScope = useMemo(
    () => ({
      label: t("chat.scope.label"),
      title: t("chat.scope.label"),
      content: <ChatScopePopover onOpenSettings={handleOpenSettings} />,
    }),
    [t, handleOpenSettings]
  );
  const panelKey = `${incognito ? `${storageKey}:incognito` : storageKey}:${sessionRevision}`;

  return (
    <div className={styles.container}>
      <PageHeader title={t("chat.title")} />
      <PageBody layout="fill">
        <OpenHandoffsBanner />
        {/* The panel remounts when its key changes: wait, so nothing typed before is lost. */}
        {storageKey ? (
          <ChatPanel
            key={panelKey}
            storageKey={storageKey}
            remote={remote}
            standalone
            focusOnMount
            onClose={NOOP}
            api="/api/gen/agent"
            stream={chatStream}
            domainContext={HOSPITALITY_DOMAIN_CONTEXT}
            getAccessToken={getAccessToken}
            registry={registry}
            requestContext={requestContext}
            suggestions={suggestions}
            describeAction={describeAction}
            describeDenial={describeDenial}
            resourceIcon={chatResourceIcon}
            headerIcon={<ResourceChip resource="chat" size={24} />}
            headerTitle={t("chat.title")}
            welcome={welcome}
            describeTool={describeTool}
            toolSkeleton={hospitalityToolSkeleton}
            onHighlightRecord={setChatHighlight}
            resolveRecordRef={resolveChatRecordRef}
            onFeedback={sendFeedback}
            onUndo={onUndo}
            onNavigate={onChatNavigate}
            history={history}
            agentScope={agentScope}
            voiceInput
            handoffDraft={handoffDraft}
            onHandoff={onHandoff}
            incognito={incognito}
            onIncognitoChange={setIncognito}
            onManageMemory={handleManageMemory}
          />
        ) : (
          <LoadingPage />
        )}
      </PageBody>
    </div>
  );
}

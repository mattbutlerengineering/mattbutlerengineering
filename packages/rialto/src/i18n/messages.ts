import type {
  TapeChartOverlapKind,
  TapeChartRoomStatus,
  TapeChartStatus,
} from "../components/TapeChart/types";

/**
 * TapeChart's built-in labels, grouped because they mirror the component's
 * own `strings` prop field for field (a consumer's `strings` still wins).
 */
export interface TapeChartMessages {
  readonly regionLabel: string;
  readonly roomsColumnLabel: string;
  readonly arrivalsLabel: string;
  readonly departuresLabel: string;
  readonly inHouseLabel: string;
  readonly viewModeToggleLabel: string;
  readonly viewModeGridLabel: string;
  readonly viewModeListLabel: string;
  readonly todayLabel: string;
  readonly emptyTitle: string;
  readonly emptyBody: string;
  readonly errorTitle: string;
  readonly loadingLabel: string;
  readonly moveDialogTitle: string;
  readonly moveConfirmLabel: string;
  readonly conflictWarning: string;
  readonly statusLabels: Readonly<Record<TapeChartStatus, string>>;
  readonly roomStatusLabels: Readonly<Record<TapeChartRoomStatus, string>>;
  readonly overlapLabels: Readonly<Record<TapeChartOverlapKind, string>>;
  /** Night count with its noun, e.g. "2 nights". */
  readonly nightsLabel: (count: number) => string;
  /** Party size with its noun, e.g. "2 guests". */
  readonly partySizeLabel: (count: number) => string;
  /** Arrival count with its noun, e.g. "1 arrival". Spoken in day-header names. */
  readonly arrivalsCountLabel: (count: number) => string;
  /** Departure count with its noun, e.g. "1 departure". Spoken in day-header names. */
  readonly departuresCountLabel: (count: number) => string;
  /** Booking channel in the reservation's accessible name, e.g. "via Direct". */
  readonly viaSource: (source: string) => string;
  /** Block reason in the reservation's accessible name, e.g. "reason: Maintenance". */
  readonly blockedReason: (reason: string) => string;
}

/** Reservation status words, keyed by the normalized status (see `booking-vocabulary.ts`). */
export interface ReservationStatusMessages {
  readonly pending: string;
  readonly confirmed: string;
  readonly cancelled: string;
  readonly completed: string;
  readonly noShow: string;
  readonly seated: string;
}

/** Guest risk words, keyed by the normalized risk score. */
export interface GuestRiskMessages {
  readonly trusted: string;
  readonly standard: string;
  readonly risky: string;
}

/** Timeline event status words announced to assistive technology. */
export interface TimelineStatusMessages {
  readonly completed: string;
  readonly active: string;
  readonly upcoming: string;
  readonly error: string;
}

/** AgentMark accessible status words for each state. */
export interface AgentMarkStatusMessages {
  readonly idle: string;
  readonly thinking: string;
  readonly working: string;
  readonly streaming: string;
  readonly awaiting: string;
  readonly incognito: string;
}

/**
 * Every user-visible string Rialto renders by itself, as one typed dictionary
 * (ADR-028). en-US is the inline default; other locales ship as their own
 * subpath modules typed `RialtoMessages`, so a missing key fails typecheck.
 *
 * Keys are added as components migrate onto `useRialtoLocale()` — each new key
 * lands with its value in every locale module. Interpolated entries are
 * functions, e.g. `removeItem: (label: string) => string`.
 */
export interface RialtoMessages {
  /** Accessible name of a control that dismisses a notice (Alert, Banner). */
  readonly dismiss: string;
  /** Accessible name of the Toast dismiss button. */
  readonly dismissNotification: string;
  /** Accessible name of a control that closes a surface (Drawer, Popover). */
  readonly close: string;
  /** Accessible name of the Dialog close button. */
  readonly closeDialog: string;
  /** Fallback accessible name of a Dialog with no title. */
  readonly dialog: string;
  /** Fallback accessible name of a Drawer with no title. */
  readonly drawer: string;
  /** Accessible name of the Drawer header button that expands a sidecar into a full view. */
  readonly drawerExpand: string;
  /** Fallback accessible name of a Popover with no title. */
  readonly popover: string;
  /** NeonSign banner shape: the decorative script line printed above OPEN. */
  readonly neonSignLead: string;
  /** Accessible name of a HoverCard's preview surface. */
  readonly preview: string;
  /** Accessible name of the Toast region. */
  readonly notifications: string;
  /** Default ConfirmDialog confirm button label. */
  readonly confirm: string;
  /** Default ConfirmDialog cancel button label. */
  readonly cancel: string;
  /** Accessible name and tooltip for CopyButton in its idle state. */
  readonly copy: string;
  /** Confirmation label, tooltip, and announcement for CopyButton after copying. */
  readonly copied: string;
  /** Error label, tooltip, and announcement for CopyButton when copying fails. */
  readonly copyFailed: string;
  /** Accessible name of the Pagination nav. */
  readonly pagination: string;
  /** Pagination previous-page button. */
  readonly previousPage: string;
  /** Pagination next-page button. */
  readonly nextPage: string;
  /** Accessible name of a Pagination page button. */
  readonly pageNumber: (page: number) => string;
  /** Polite live-region announcement after a Pagination page change. */
  readonly pageStatus: (page: number, total: number) => string;
  /** Calendar and DateRange previous-month button. */
  readonly previousMonth: string;
  /** Calendar and DateRange next-month button. */
  readonly nextMonth: string;
  /** Accessible name of a DatePicker with no label. */
  readonly chooseDate: string;
  /** Problem under an editable DatePicker whose typed text is not a date. */
  readonly enterDate: string;
  /** Problem under an editable DatePicker for a typed date before `min` (the formatted earliest date). */
  readonly dateTooEarly: (earliest: string) => string;
  /** Problem under an editable DatePicker for a typed date after `max` (the formatted latest date). */
  readonly dateTooLate: (latest: string) => string;
  /** Problem under an editable DatePicker for a typed date its `isDateDisabled` refuses. */
  readonly dateUnavailable: string;
  /** Accessible name of a DateRangePicker with no label. */
  readonly chooseDateRange: string;
  /** Accessible name of a TimePicker with no label. */
  readonly chooseTime: string;
  /** NumberInput decrement button. */
  readonly decrease: string;
  /** NumberInput increment button. */
  readonly increase: string;
  /** Marker after the label of an optional NumberInput. */
  readonly optional: string;
  /** NumberInput polite live-region announcement when a typed value is clamped or snapped on blur. */
  readonly valueAdjusted: (value: string) => string;
  /** Accessible name of the Breadcrumb nav. */
  readonly breadcrumb: string;
  /** Accessible name of the Steps list. */
  readonly progressSteps: string;
  /** Wizard Back button. */
  readonly wizardBack: string;
  /** Wizard Next button. */
  readonly wizardNext: string;
  /** Wizard submit button on the last step. */
  readonly wizardSubmit: string;
  /** Wizard polite live-region announcement after a step change. */
  readonly wizardStepAnnouncement: (current: number, total: number, title: string) => string;
  /** Wizard alert when the submit handler rejects. */
  readonly wizardSubmitFailed: string;
  /** Accessible name of the Timeline list. */
  readonly timeline: string;
  /** Visually hidden status labels announced for each Timeline event. */
  readonly timelineStatus: TimelineStatusMessages;
  /** Accessible name of the Sidebar nav. */
  readonly sidebarNavigation: string;
  /** Sidebar toggle while collapsed. */
  readonly expandSidebar: string;
  /** Sidebar toggle while expanded. */
  readonly collapseSidebar: string;
  /** Default accessible name of Navbar and NavigationMenu. */
  readonly mainNavigation: string;
  /** Navbar submenu chevron button. */
  readonly toggleSubmenu: string;
  /** Default Navbar search placeholder. */
  readonly searchPlaceholder: string;
  /** Accessible name of the GlobalNav. */
  readonly globalNavigation: string;
  /** GlobalNav mobile menu button while closed. */
  readonly openMenu: string;
  /** GlobalNav mobile menu button while open. */
  readonly closeMenu: string;
  /** Accessible name of a ScrollArea region. */
  readonly scrollableContent: string;
  /** Accessible name of a SkeletonGroup. */
  readonly loadingContent: string;
  /** Fallback alt text of an uploaded ImageUpload preview. */
  readonly uploadedImage: string;
  /** ImageUpload progress bar name. */
  readonly uploadProgress: string;
  /** ImageUpload completion status. */
  readonly uploadComplete: string;
  /** ImageUpload replace button. */
  readonly replaceImage: string;
  /** ImageUpload empty-tile label. */
  readonly addImage: string;
  /** ImageUpload validation message: file larger than `maxSize`. */
  readonly fileTooLarge: (max: string, actual: string) => string;
  /** ImageUpload validation message: file type outside `accept`. */
  readonly fileTypeNotAccepted: (accept: string) => string;
  /** FileUpload browse button label. */
  readonly chooseFiles: string;
  /** FileUpload drop-zone prompt shown beside the browse button. */
  readonly dropFilesHint: string;
  /** FileUpload rejection: more files than `maxFiles` allows. */
  readonly tooManyFiles: (max: number) => string;
  /** FileUpload rejection: name, size and lastModified match a file already listed. */
  readonly fileAlreadyAdded: string;
  /** FileUpload per-file rejection line, e.g. "menu.png: File type not accepted". */
  readonly fileRejected: (name: string, reason: string) => string;
  /** FileUpload live announcement after files are added. */
  readonly filesAdded: (count: number) => string;
  /** FileUpload live announcement after files are rejected. */
  readonly filesRejected: (count: number) => string;
  /** FileUpload live announcement after a file is removed. */
  readonly fileRemoved: (name: string) => string;
  /** Accessible name of a control that removes a tag or chip, e.g. "Remove VIP". */
  readonly removeItem: (label: string) => string;
  /** TagsInput live-region announcement: a tag was added. */
  readonly tagAdded: (label: string) => string;
  /** TagsInput live-region announcement: a tag was removed. */
  readonly tagRemoved: (label: string) => string;
  /** TagsInput live-region announcement: a duplicate tag was rejected. */
  readonly tagDuplicate: (label: string) => string;
  /** TagsInput live-region announcement: the tag limit was reached. */
  readonly tagLimitReached: (max: number) => string;
  /** Accessible name of an AvatarGroup overflow count. */
  readonly moreCount: (count: number) => string;
  /** Accessible name of an AvatarGroup when no member names are available. */
  readonly avatarGroup: string;
  /** Accessible name of one PinInput digit cell (1-based `index`). */
  readonly digitOf: (index: number, length: number) => string;
  /** Chalkboard item sold-out marker. */
  readonly soldOut: string;
  /** DataTable select-all checkbox label (screen-reader only). */
  readonly selectAllRows: string;
  /** DataTable single-select column header (screen-reader only). */
  readonly selectRow: string;
  /** ErrorBoundary default heading. */
  readonly errorTitle: string;
  /** ErrorBoundary default message. */
  readonly errorMessage: string;
  /** ErrorBoundary refresh button. */
  readonly refreshPage: string;
  /** Accessible name of the CommandPalette dialog. */
  readonly commandPalette: string;
  /** Accessible name of the CommandPalette search input. */
  readonly searchCommands: string;
  /** Accessible name of the CommandPalette results list. */
  readonly commandResults: string;
  /** CommandPalette empty state. */
  readonly noResults: string;
  /** CommandPalette footer hint beside the arrow keys. */
  readonly navigateHint: string;
  /** CommandPalette footer hint beside the enter key. */
  readonly selectHint: string;
  /** CommandPalette footer hint beside the escape key. */
  readonly closeHint: string;
  /** Generic busy-region accessible name. */
  readonly loading: string;
  /** Retry button (ChatPanel error). */
  readonly tryAgain: string;
  /** ChatPanel pending-action confirm button name. */
  readonly confirmAction: string;
  /** ChatPanel pending-action cancel button name. */
  readonly cancelAction: string;
  /** ChatPanel message input name. */
  readonly chatInput: string;
  /** ChatPanel message input placeholder. */
  readonly chatPlaceholder: string;
  /** ChatPanel send button. */
  readonly send: string;
  /** ChatPanel button that stops a streaming reply. */
  readonly stop: string;
  /** ChatPanel microphone button that starts dictation. */
  readonly voiceStart: string;
  /** ChatPanel microphone button that stops dictation. */
  readonly voiceStop: string;
  /** ChatPanel status shown while the microphone is listening. */
  readonly voiceListening: string;
  /** ChatPanel label preceding live unfinalized voice dictation text. */
  readonly voiceInterimLabel: string;
  /** ChatPanel message when the browser blocks the microphone. */
  readonly voiceBlocked: string;
  /** ChatPanel message when dictation stops for any other reason. */
  readonly voiceFailed: string;
  /** ChatPanel button that ends the conversation and starts an empty one. */
  readonly newChat: string;
  /** ChatPanel button above the first message when older stored messages can be loaded. */
  readonly earlierMessages: string;
  /** ChatPanel: expands a long reply collapsed to a bounded height. */
  readonly chatShowMore: string;
  /** ChatPanel: collapses an expanded long reply or long list. */
  readonly chatShowLess: string;
  /** ChatPanel: reveals the rest of a long list in a reply; `count` items are hidden. */
  readonly chatShowMoreItems: (count: number) => string;
  /** ChatPanel: why New chat is disabled while a confirmed write is in flight. */
  readonly chatSaving: string;
  /** ChatPanel: why Send is disabled while another chat's confirmed write is in flight. */
  readonly chatSavingElsewhere: string;
  /** ChatPanel: why Confirm and Retry are disabled during another chat's confirmed write. */
  readonly chatHeldElsewhere: string;
  /** ChatPanel button that starts handing the conversation to a manager. */
  readonly handoffAction: string;
  /** ChatPanel toolbar toggle for incognito mode (pauses memory and persistence). */
  readonly chatIncognito: string;
  /** ChatPanel status bar shown while incognito mode is active. */
  readonly chatIncognitoNotice: string;
  /** ChatPanel pill label when the agent saves a memory note during a reply. */
  readonly chatMemoryUpdated: string;
  /** ChatPanel action beside the memory pill to open memory settings. */
  readonly chatManageMemory: string;
  /** ChatPanel handoff card title, asking staff to confirm. */
  readonly handoffTitle: string;
  /** ChatPanel handoff card label for why the conversation is handed off. */
  readonly handoffReason: string;
  /** ChatPanel handoff card label for recipient selector. */
  readonly handoffRecipient: string;
  /** ChatPanel handoff card label for optional shift note. */
  readonly handoffNote: string;
  /** ChatPanel handoff card placeholder for optional shift note. */
  readonly handoffNotePlaceholder: string;
  /** ChatPanel handoff card label for pending actions list. */
  readonly handoffPendingActions: string;
  /** ChatPanel handoff card label for the AI summary. */
  readonly handoffSummary: string;
  /** ChatPanel handoff card label for the suggested next step. */
  readonly handoffNextStep: string;
  /** ChatPanel handoff card confirm button. */
  readonly handoffConfirm: string;
  /** ChatPanel handoff card confirm button while the handoff is sent. */
  readonly handoffSending: string;
  /** ChatPanel handoff waiting state; `manager` is who the host named, if anyone. */
  readonly handoffWaiting: (manager?: string) => string;
  /** ChatPanel link to the conversation transcript on the handoff card. */
  readonly handoffTranscript: string;
  /** ChatPanel error when the handoff was not sent; the composer stays on. */
  readonly handoffFailed: string;
  /** ChatPanel note under a message that waits for the reply in flight to finish. */
  readonly chatQueued: string;
  /** ChatPanel button that interrupts the current stream and sends the note now. */
  readonly chatSteer: string;
  /** ChatPanel button that queues the note to send after the current reply finishes. */
  readonly chatQueue: string;
  /** ChatPanel short hint explaining what Queue does. */
  readonly chatQueueHint: string;
  /** ChatPanel header button that toggles the thread history view. */
  readonly chatHistoryToggle: string;
  /** ChatPanel header button that returns from thread history to the active chat. */
  readonly chatHistoryClose: string;
  /** ChatPanel header button/title for the Agent Scope & Memory popover. */
  readonly chatScopeButton: string;
  /** ProposalCard badge label for an internal reversible change. */
  readonly proposalImpactInternal: string;
  /** ProposalCard badge label for a guest-facing external change. */
  readonly proposalImpactExternal: string;
  /** Status region text while the agent works on a reply. */
  readonly chatGenerating: string;
  /** Status region text when a reply has finished. */
  readonly chatReplyReady: string;
  /** Accessible name of the user's message. */
  readonly chatYouSaid: string;
  /** Accessible name of the agent's message. */
  readonly chatAgentSaid: string;
  /** ChatPanel header status when waiting on staff to approve a proposal or plan. */
  readonly chatStatusApproval: string;
  /** ChatPanel floating button when new tokens or steps arrive while scrolled up. */
  readonly chatJumpNewReply: string;
  /** ChatPanel floating button when a proposal or plan awaits approval while scrolled up. */
  readonly chatJumpApproval: string;
  /** ChatPanel default welcome heading shown on an empty conversation. */
  readonly chatWelcomeTitle: string;
  /** ChatPanel default welcome description shown when no starters are visible. */
  readonly chatWelcomeDescription: string;
  /** ChatPanel default welcome description shown when starter suggestions are visible. */
  readonly chatWelcomeDescriptionWithStarters: string;
  /** ChatPanel accessible name for the starter-suggestion group. */
  readonly chatSuggestions: string;
  /** PromptStarters accessible name for the group of starter cards. */
  readonly promptStarters: string;
  /** FollowUpChips accessible name for the group of next-step chips. */
  readonly followUpChips: string;
  /** ChatHistory accessible name for the whole list of past chats. */
  readonly chatHistory: string;
  /** ChatHistory accessible name and label of the search box. */
  readonly chatHistorySearch: string;
  /** ChatHistory button that starts a fresh chat. */
  readonly chatHistoryNew: string;
  /** ChatHistory polite announcement of how many chats match the search. */
  readonly chatHistoryCount: (count: number) => string;
  /** ChatHistory empty state when there are no past chats. */
  readonly chatHistoryEmpty: string;
  /** ChatHistory state when the search matches no chat. */
  readonly chatHistoryNoResults: string;
  /** ChatHistory error text when the list did not load. */
  readonly chatHistoryError: string;
  /** ChatHistory button that loads the list again. */
  readonly chatHistoryRetry: string;
  /** ChatHistory marker on a chat that waits for the person's answer. */
  readonly chatHistoryPending: string;
  /** ChatHistory title shown for a chat with no title. */
  readonly chatHistoryUntitled: string;
  /** ChatHistory accessible name of a row's delete button. */
  readonly chatHistoryDeleteChat: (title: string) => string;
  /** ChatHistory inline question before a chat is deleted. */
  readonly chatHistoryDeleteAsk: string;
  /** ChatHistory button that confirms the delete. */
  readonly chatHistoryDeleteConfirm: string;
  /** ChatHistory button that keeps the chat instead of deleting it. */
  readonly chatHistoryKeep: string;
  /** ChatHistory hidden hint that the Delete key removes the focused chat. */
  readonly chatHistoryDeleteHint: string;
  /** ChoiceCard hint under a question that accepts several answers. */
  readonly choiceMultiHint: string;
  /** ChoiceCard label of the free-text option. */
  readonly choiceOther: string;
  /** ChoiceCard accessible name for the free-text answer input. */
  readonly choiceOtherInput: string;
  /** ChoiceCard button that sends the chosen answer. */
  readonly choiceSend: string;
  /** ChoiceCard button that declines to answer; also the text sent for it. */
  readonly choiceSkip: string;
  /** ChoiceCard tag on the option the agent recommends. */
  readonly choiceRecommended: string;
  /** ChatPanel accessible name for the thumbs under a reply. */
  readonly chatRateReply: string;
  /** ChatPanel thumbs up name. */
  readonly chatGoodReply: string;
  /** ChatPanel thumbs down name. */
  readonly chatBadReply: string;
  /** ChatPanel label of the comment box offered after a thumbs down. */
  readonly chatFeedbackComment: string;
  /** ChatPanel button that sends that comment. */
  readonly chatFeedbackSend: string;
  /** ChatPanel note once the comment has been sent. */
  readonly chatFeedbackSent: string;
  /** ChatPanel: a rating or comment did not save. */
  readonly chatFeedbackFailed: string;
  /** AgentLabel badge text. */
  readonly agentLabel: string;
  /** AgentMark accessible status label for each state. */
  readonly agentState: AgentMarkStatusMessages;
  /** AgentLabel button name, given the badge text. */
  readonly agentLabelButton: (label: string) => string;
  /** AgentLabel popover title. */
  readonly agentLabelTitle: string;
  /** AgentLabel heading above the list of data the agent used. */
  readonly agentLabelDataUsed: string;
  /** AgentLabel closing line: the agent can be wrong. */
  readonly agentLabelVerify: string;
  /** UndoToast text: what the agent saved (`what` is the record's name). */
  readonly agentSaved: (what: string) => string;
  /** UndoToast button that reverses the save. */
  readonly undo: string;
  /** UndoToast: the last moment Undo works, as a clock time. */
  readonly undoUntil: (time: string) => string;
  /** UndoToast while the undo request is in flight. */
  readonly undoing: string;
  /** UndoToast after a successful undo. */
  readonly undone: string;
  /** UndoToast when the undo request failed. */
  readonly undoFailed: string;
  /** UndoToast once the window has closed. */
  readonly undoExpired: string;
  /** ContextChip group name: the screen the agent can see. */
  readonly contextChipGroup: string;
  /** ContextChip button that stops sharing the open screen. */
  readonly contextStop: string;
  /** ContextChip button that shares the open screen again. */
  readonly contextResume: string;
  /** ContextChip text while the screen is not shared. */
  readonly contextOff: string;
  /** ChatPanel note under a reply whose proposed action the user cancelled. */
  readonly actionCancelled: string;
  /** ChatPanel form error when a confirmed write was not reported as saved. */
  readonly actionNotSaved: string;
  readonly actionWontResend: string;
  /** ChatPanel reply text for a turn that only proposed a write. */
  readonly actionProposed: string;
  /** Read-only chat field with no value. */
  readonly notSet: string;
  /** Proposal field diff: visually hidden word before the old value. */
  readonly diffWas: string;
  /** Proposal field diff: visually hidden word before the new value. */
  readonly diffNow: string;
  /** Proposal field diff: visible Revert button text. */
  readonly diffRevert: string;
  /** Proposal field diff: accessible name of the Revert button, naming the field. */
  readonly diffRevertField: (label: string) => string;
  /** SourceChip: accessible name of a numbered citation, naming the record it opens. */
  readonly sourceLabel: (n: number, label: string) => string;
  /** Read-only chat boolean field that is on. */
  readonly yes: string;
  /** Read-only chat boolean field that is off. */
  readonly no: string;
  /** ChatPanel drawer title. */
  readonly chat: string;
  /** ChatPanel tool denial: what was refused (from `describeTool`) and what to do instead. */
  readonly toolBlocked: (action: string) => string;
  /** AgentActivity: accessible name of the list of steps the agent took. */
  readonly agentActivity: string;
  /** AgentActivity: status word on a step in progress. */
  readonly agentStepRunning: string;
  /** AgentActivity: status word on a step that finished. */
  readonly agentStepDone: string;
  /** AgentActivity: status word on a step that did not work. */
  readonly agentStepFailed: string;
  /** AgentActivity: the collapsed summary once every step is done. */
  readonly agentActivityDone: (count: number) => string;
  /** PlanPreview: heading above the steps the agent proposes. */
  readonly planHeading: (count: number) => string;
  /** PlanPreview: button that starts the plan. */
  readonly planProceed: string;
  /** PlanPreview: Proceed label when a subset of steps is selected. */
  readonly planProceedSelected: (selected: number, total: number) => string;
  /** PlanPreview: text shown when staff uncheck every step. */
  readonly planNoStepsSelected: string;
  /** PlanPreview: button that lets staff change the plan before it starts. */
  readonly planEdit: string;
  /** PlanPreview: button that drops the plan. */
  readonly planCancel: string;
  /** PlanPreview: status word on a step that finished. */
  readonly planStepDone: string;
  /** PlanPreview: status word on the step in progress. */
  readonly planStepCurrent: string;
  /** PlanPreview: status word on a step still to come. */
  readonly planStepNext: string;
  /** ChatPanel: the message sent for staff when they proceed with a plan. */
  readonly planProceedMessage: string;
  /** ChatPanel: the message sent when staff proceed with only some steps selected. */
  readonly planSkippedStepsMessage: (kept: readonly string[], skipped: readonly string[]) => string;
  /** ChatPanel: the message sent for staff when they cancel a plan. */
  readonly planCancelMessage: string;
  /** TapeChart list-row fallback name when a reservation has no guest. */
  readonly reservation: string;
  /** TapeChart list-row date span, e.g. "Mon, Jan 5 to Wed, Jan 7". */
  readonly dateSpan: (start: string, end: string) => string;
  /** Select trigger placeholder when nothing is chosen. */
  readonly selectPlaceholder: string;
  /** Combobox loading state. */
  readonly loadingEllipsis: string;
  /** Combobox and Autocomplete empty list. */
  readonly noOptions: string;
  /** Table and DataTable empty body. */
  readonly noData: string;
  /** CommandPalette search placeholder. */
  readonly searchCommandsPlaceholder: string;
  /** Accessible name of the Footer link columns. */
  readonly footerLinks: string;
  /** ThemeToggle name while dark (pressing it switches to light). */
  readonly switchToLightMode: string;
  /** ThemeToggle name while light (pressing it switches to dark). */
  readonly switchToDarkMode: string;
  /** Form error-summary heading for `count` invalid fields. Each locale picks its own plural form (French singular covers 0 and 1). */
  readonly fieldsNeedAttention: (count: number) => string;
  /** TapeChart noun after a separately formatted reservation count, capitalized ("Reservation" / "Reservations"). */
  readonly reservationCount: (count: number) => string;
  /** DataTable per-row checkbox name when no `selectionLabel` is given (screen-reader only). */
  readonly selectThisRow: string;
  /** PinInput live-region announcement once every cell is filled. */
  readonly codeComplete: string;
  /** ChatPanel tool-denial reason when the server sends none. */
  readonly notAllowed: string;
  /** TextArea character-counter announcement; `over` adds the over-limit note. */
  readonly characterCount: (current: number, max: number, over: boolean) => string;
  /** Combobox live-region announcement of `count` (at least 1) visible options. */
  readonly resultsAvailable: (count: number) => string;
  /** Party size line of a reservation or open-times list, e.g. "Party of 4". */
  readonly partyOf: (count: number) => string;
  /** A guest's visit count with its noun; each locale picks its own plural form. */
  readonly visitCount: (count: number) => string;
  /** Reservation status words. A copy of the hospitality dashboard's `timeline.status.*`, pinned by its drift test. */
  readonly reservationStatus: ReservationStatusMessages;
  /** Guest risk words. A copy of the hospitality dashboard's `crm.risk.*`, pinned by its drift test. */
  readonly guestRisk: GuestRiskMessages;
  /** Name shown for a reservation with no guest. A copy of the dashboard's `home.reservations.walkIn`. */
  readonly walkIn: string;
  /** TimeSlots line when a day has no open times. */
  readonly noOpenTimes: string;
  /** Accessible name of the ReservationList list. */
  readonly reservations: string;
  /** Accessible name of the TimeSlots list. */
  readonly openTimes: string;
  /** Accessible name of the GuestCards list. */
  readonly guests: string;
  /** TapeChart default labels; its `strings` prop overrides them. */
  readonly tapeChart: TapeChartMessages;
  /** TiltCard default labels for the flip control. */
  readonly tiltCard: {
    readonly flipToBack: string;
    readonly flipToFront: string;
  };
  /** PaymentCard default labels and status copy. */
  readonly paymentCard: {
    readonly regionLabel: string;
    readonly cardholderLabel: string;
    readonly expiresLabel: string;
    readonly securityCodeLabel: string;
    readonly cardNumberLabel: string;
    readonly authorizedSignature: string;
    readonly statusLabels: {
      readonly active: string;
      readonly depositHeld: string;
      readonly cardOnFile: string;
      readonly expired: string;
    };
    readonly networkLabels: {
      readonly visa: string;
      readonly mastercard: string;
      readonly amex: string;
      readonly discover: string;
      readonly generic: string;
    };
    readonly placeholderName: string;
    readonly placeholderExpiry: string;
    readonly cvcHint: string;
    readonly cvcHintAmex: string;
    readonly policyHeading: string;
  };
  /** LoyaltyCard default labels and back-of-card copy. */
  readonly loyaltyCard: {
    readonly regionLabel: (venueName: string) => string;
    readonly memberLabel: string;
    readonly tierLabel: string;
    readonly pointsLabel: string;
    readonly memberIdLabel: string;
    readonly perksHeading: string;
    readonly qrLabel: (memberId: string) => string;
    readonly scanPrompt: string;
  };
}

export const enUS: RialtoMessages = {
  dismiss: "Dismiss",
  dismissNotification: "Dismiss notification",
  close: "Close",
  closeDialog: "Close dialog",
  dialog: "Dialog",
  drawer: "Drawer",
  drawerExpand: "Expand to full view",
  popover: "Popover",
  neonSignLead: "Yes, we're",
  preview: "Preview",
  notifications: "Notifications",
  confirm: "Confirm",
  cancel: "Cancel",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Copy failed",
  pagination: "Pagination",
  previousPage: "Previous page",
  nextPage: "Next page",
  pageNumber: (page) => `Page ${page}`,
  pageStatus: (page, total) => `Page ${page} of ${total}`,
  previousMonth: "Previous month",
  nextMonth: "Next month",
  chooseDate: "Choose date",
  enterDate: "Enter a date",
  dateTooEarly: (earliest) => `Enter a date on or after ${earliest}`,
  dateTooLate: (latest) => `Enter a date on or before ${latest}`,
  dateUnavailable: "That date is not available",
  chooseDateRange: "Choose date range",
  chooseTime: "Choose time",
  decrease: "Decrease",
  increase: "Increase",
  optional: "(optional)",
  valueAdjusted: (value) => `Adjusted to ${value}`,
  breadcrumb: "Breadcrumb",
  progressSteps: "Progress steps",
  wizardBack: "Back",
  wizardNext: "Next",
  wizardSubmit: "Submit",
  wizardStepAnnouncement: (current, total, title) => `Step ${current} of ${total}: ${title}`,
  wizardSubmitFailed: "We could not submit this. Try again.",
  timeline: "Timeline",
  timelineStatus: {
    completed: "Completed",
    active: "Active",
    upcoming: "Upcoming",
    error: "Error",
  },
  sidebarNavigation: "Sidebar navigation",
  expandSidebar: "Expand sidebar",
  collapseSidebar: "Collapse sidebar",
  mainNavigation: "Main navigation",
  toggleSubmenu: "Toggle submenu",
  searchPlaceholder: "Search...",
  globalNavigation: "Global navigation",
  openMenu: "Open menu",
  closeMenu: "Close menu",
  scrollableContent: "Scrollable content",
  loadingContent: "Loading content",
  uploadedImage: "Uploaded image",
  uploadProgress: "Upload progress",
  uploadComplete: "Upload complete",
  replaceImage: "Replace",
  addImage: "Add image",
  fileTooLarge: (max, actual) => `File exceeds maximum size of ${max} — this file is ${actual}`,
  fileTypeNotAccepted: (accept) => `File type not accepted. Accepted: ${accept}`,
  chooseFiles: "Choose files",
  dropFilesHint: "or drop files here",
  tooManyFiles: (max) => `Only ${max} ${max === 1 ? "file" : "files"} allowed`,
  fileAlreadyAdded: "Already added",
  fileRejected: (name, reason) => `${name}: ${reason}`,
  filesAdded: (count) => `${count} ${count === 1 ? "file" : "files"} added`,
  filesRejected: (count) => `${count} ${count === 1 ? "file" : "files"} rejected`,
  fileRemoved: (name) => `${name} removed`,
  removeItem: (label) => `Remove ${label}`,
  tagAdded: (label) => `${label} added`,
  tagRemoved: (label) => `${label} removed`,
  tagDuplicate: (label) => `${label} is already added`,
  tagLimitReached: (max) => `Tag limit of ${max} reached`,
  moreCount: (count) => `${count} more`,
  avatarGroup: "Avatar group",
  digitOf: (index, length) => `Digit ${index} of ${length}`,
  soldOut: "sold out",
  selectAllRows: "Select all rows",
  selectRow: "Select",
  errorTitle: "Something went wrong",
  errorMessage: "An unexpected error occurred. Please try refreshing the page.",
  refreshPage: "Refresh page",
  commandPalette: "Command palette",
  searchCommands: "Search commands",
  commandResults: "Command results",
  noResults: "No results found",
  navigateHint: "navigate",
  selectHint: "select",
  closeHint: "close",
  loading: "Loading",
  tryAgain: "Try again",
  confirmAction: "Confirm action",
  cancelAction: "Cancel action",
  chatInput: "Chat input",
  chatPlaceholder: "Ask about availability, reservations...",
  send: "Send",
  stop: "Stop",
  voiceStart: "Start voice input",
  voiceStop: "Stop voice input",
  voiceListening: "Listening…",
  voiceInterimLabel: "Hearing:",
  voiceBlocked: "The microphone is blocked. Allow it in your browser settings to dictate.",
  voiceFailed: "Voice input stopped. Try again.",
  newChat: "New chat",
  earlierMessages: "Show earlier messages",
  chatShowMore: "Show more",
  chatShowLess: "Show less",
  chatShowMoreItems: (count) => `Show ${count} more`,
  chatSaving:
    "Saving a change. Start a new chat once it finishes. If it does not, reload and check that it saved.",
  chatSavingElsewhere: "Another chat is saving a change. Send once it finishes.",
  chatHeldElsewhere: "Another chat is saving a change. Wait for it to finish.",
  handoffAction: "Hand off to manager",
  chatIncognito: "Incognito",
  chatIncognitoNotice: "Incognito is on — memory and chat history are paused.",
  chatMemoryUpdated: "Memory updated",
  chatManageMemory: "Manage",
  handoffTitle: "Hand off to a manager?",
  handoffReason: "Reason",
  handoffRecipient: "Hand off to",
  handoffNote: "Shift note (optional)",
  handoffNotePlaceholder: "Add context for your teammate…",
  handoffPendingActions: "Pending actions",
  handoffSummary: "Summary",
  handoffNextStep: "Suggested next step",
  handoffConfirm: "Hand off",
  handoffSending: "Handing off",
  handoffWaiting: (manager) => (manager ? `Waiting for ${manager}` : "Waiting for a manager"),
  handoffTranscript: "View transcript",
  handoffFailed: "The handoff did not go through. Nothing was sent. Try again.",
  chatQueued: "Sends when the reply finishes",
  chatSteer: "Steer",
  chatQueue: "Queue",
  chatQueueHint: "Send after reply",
  chatHistoryToggle: "History",
  chatHistoryClose: "Back to chat",
  chatScopeButton: "Scope & memory",
  proposalImpactInternal: "Internal",
  proposalImpactExternal: "Guest-facing",
  chatGenerating: "Generating reply",
  chatReplyReady: "Reply ready",
  chatYouSaid: "You said",
  chatAgentSaid: "Agent said",
  chatStatusApproval: "Needs approval",
  chatJumpNewReply: "New reply",
  chatJumpApproval: "Waiting for approval",
  chatWelcomeTitle: "What would you like to work on?",
  chatWelcomeDescription: "Describe what you need and I'll walk you through it.",
  chatWelcomeDescriptionWithStarters: "Ask a question or pick a suggestion below.",
  chatSuggestions: "Suggested questions",
  promptStarters: "Ways to start",
  followUpChips: "Suggested next steps",
  chatHistory: "Chat history",
  chatHistorySearch: "Search chats",
  chatHistoryNew: "New chat",
  chatHistoryCount: (count) => `${count} chat${count === 1 ? "" : "s"} found`,
  chatHistoryEmpty: "No past chats yet",
  chatHistoryNoResults: "No chats match your search",
  chatHistoryError: "Couldn't load your chats",
  chatHistoryRetry: "Try again",
  chatHistoryPending: "Waiting for your answer",
  chatHistoryUntitled: "Untitled chat",
  chatHistoryDeleteChat: (title) => `Delete chat: ${title}`,
  chatHistoryDeleteAsk: "Delete this chat?",
  chatHistoryDeleteConfirm: "Delete",
  chatHistoryKeep: "Keep",
  chatHistoryDeleteHint: "Press Delete to remove a chat",
  choiceMultiHint: "Choose all that apply",
  choiceOther: "Other",
  choiceOtherInput: "Your answer",
  choiceSend: "Send answer",
  choiceSkip: "Skip",
  choiceRecommended: "Recommended",
  chatRateReply: "Rate this answer",
  chatGoodReply: "Good answer",
  chatBadReply: "Bad answer",
  chatFeedbackComment: "What went wrong? (optional)",
  chatFeedbackSend: "Send comment",
  chatFeedbackSent: "Comment sent",
  chatFeedbackFailed: "Your rating was not saved. Try again.",
  agentLabel: "AI",
  agentState: {
    idle: "Ready",
    thinking: "Thinking",
    working: "Working",
    streaming: "Responding",
    awaiting: "Needs confirmation",
    incognito: "Incognito",
  },
  agentLabelButton: (label) => `${label}: what the agent did`,
  agentLabelTitle: "What the agent did",
  agentLabelDataUsed: "Data it used",
  agentLabelVerify: "Check these results before you rely on them.",
  agentSaved: (what) => `Agent saved ${what}`,
  undo: "Undo",
  undoUntil: (time) => `Undo until ${time}`,
  undoing: "Undoing...",
  undone: "Undone",
  undoFailed: "Could not undo. Try again.",
  undoExpired: "Undo window ended",
  contextChipGroup: "What the agent can see",
  contextStop: "Stop using this screen",
  contextResume: "Use this screen",
  contextOff: "Not shared with the agent",
  actionCancelled: "Cancelled. Nothing was changed.",
  actionNotSaved: "Couldn’t confirm the save. Check before trying again.",
  actionWontResend: "This card won’t send it again. To retry, ask for the change again.",
  actionProposed: "Proposed for your confirmation.",
  notSet: "Not set",
  diffWas: "was",
  diffNow: "now",
  diffRevert: "Revert",
  diffRevertField: (label) => `Revert ${label}`,
  sourceLabel: (n, label) => `Source ${n}: ${label}`,
  yes: "Yes",
  no: "No",
  chat: "Chat",
  toolBlocked: (action) =>
    `${action}: chat is not allowed to do this. Do it yourself outside chat.`,
  agentActivity: "Agent activity",
  agentStepRunning: "Running",
  agentStepDone: "Done",
  agentStepFailed: "Failed",
  agentActivityDone: (count) => (count === 1 ? "1 step done" : `${count} steps done`),
  planHeading: (count) => (count === 1 ? "Plan: 1 step" : `Plan: ${count} steps`),
  planProceed: "Proceed",
  planProceedSelected: (selected, total) => `Proceed (${selected}/${total})`,
  planNoStepsSelected: "Select at least one step to proceed.",
  planEdit: "Edit",
  planCancel: "Cancel",
  planStepDone: "Done",
  planStepCurrent: "In progress",
  planStepNext: "Next",
  planProceedMessage: "Go ahead with the plan.",
  planSkippedStepsMessage: (kept, skipped) =>
    `Go ahead with only these steps: ${kept.join("; ")}. Skip: ${skipped.join("; ")}.`,
  planCancelMessage: "Cancel the plan.",
  reservation: "Reservation",
  dateSpan: (start, end) => `${start} to ${end}`,
  selectPlaceholder: "Select…",
  loadingEllipsis: "Loading…",
  noOptions: "No results",
  noData: "No data",
  searchCommandsPlaceholder: "Search commands…",
  footerLinks: "Footer links",
  switchToLightMode: "Switch to light mode",
  switchToDarkMode: "Switch to dark mode",
  fieldsNeedAttention: (count) =>
    count === 1 ? `${count} field needs attention` : `${count} fields need attention`,
  reservationCount: (count) => (count === 1 ? "Reservation" : "Reservations"),
  selectThisRow: "Select row",
  codeComplete: "Code complete",
  notAllowed: "Not allowed",
  characterCount: (current, max, over) =>
    `${current} of ${max} characters${over ? ", over limit" : ""}`,
  resultsAvailable: (count) => `${count} result${count === 1 ? "" : "s"} available`,
  partyOf: (count) => `Party of ${count}`,
  visitCount: (count) => (count === 1 ? `${count} visit` : `${count} visits`),
  reservationStatus: {
    pending: "Pending",
    confirmed: "Confirmed",
    cancelled: "Cancelled",
    completed: "Completed",
    noShow: "No Show",
    seated: "Seated",
  },
  guestRisk: { trusted: "Trusted", standard: "Standard", risky: "Risky" },
  walkIn: "Walk-in",
  noOpenTimes: "No open times",
  reservations: "Reservations",
  openTimes: "Open times",
  guests: "Guests",
  tapeChart: {
    regionLabel: "Reservations tape chart",
    roomsColumnLabel: "Rooms",
    arrivalsLabel: "Arrivals",
    departuresLabel: "Departures",
    inHouseLabel: "In-house",
    viewModeToggleLabel: "View mode",
    viewModeGridLabel: "Grid",
    viewModeListLabel: "List",
    todayLabel: "Today",
    emptyTitle: "No rooms configured",
    emptyBody: "Add a room to start managing reservations.",
    errorTitle: "Couldn't load reservations",
    loadingLabel: "Loading reservations",
    moveDialogTitle: "Move reservation",
    moveConfirmLabel: "Move",
    conflictWarning: "This move conflicts with another reservation.",
    statusLabels: {
      tentative: "Tentative",
      confirmed: "Confirmed",
      checkedIn: "Checked in",
      checkedOut: "Checked out",
      cancelled: "Cancelled",
      noShow: "No Show",
    },
    roomStatusLabels: {
      ready: "Ready",
      dirty: "Dirty",
      outOfOrder: "Out of order",
      occupied: "Occupied",
    },
    overlapLabels: { conflict: "Double-booked", shared: "Shared occupancy" },
    nightsLabel: (count) => (count === 1 ? `${count} night` : `${count} nights`),
    partySizeLabel: (count) => (count === 1 ? `${count} guest` : `${count} guests`),
    arrivalsCountLabel: (count) => (count === 1 ? `${count} arrival` : `${count} arrivals`),
    departuresCountLabel: (count) => (count === 1 ? `${count} departure` : `${count} departures`),
    viaSource: (source) => `via ${source}`,
    blockedReason: (reason) => `reason: ${reason}`,
  },
  tiltCard: {
    flipToBack: "Flip card to back",
    flipToFront: "Flip card to front",
  },
  paymentCard: {
    regionLabel: "Payment card",
    cardholderLabel: "Cardholder",
    expiresLabel: "Expires",
    securityCodeLabel: "CVC",
    cardNumberLabel: "Card number",
    authorizedSignature: "Authorized signature",
    statusLabels: {
      active: "Active",
      depositHeld: "Deposit held",
      cardOnFile: "Card on file",
      expired: "Expired",
    },
    networkLabels: {
      visa: "Visa",
      mastercard: "Mastercard",
      amex: "American Express",
      discover: "Discover",
      generic: "Card",
    },
    placeholderName: "Guest name",
    placeholderExpiry: "MM/YY",
    cvcHint: "3-digit security code on back",
    cvcHintAmex: "4-digit security code on front",
    policyHeading: "Hold policy",
  },
  loyaltyCard: {
    regionLabel: (venueName) => `${venueName} loyalty card`,
    memberLabel: "Member",
    tierLabel: "Tier",
    pointsLabel: "Points",
    memberIdLabel: "Member ID",
    perksHeading: "Member perks",
    qrLabel: (memberId) => `Member pass code for ${memberId}`,
    scanPrompt: "Show at host stand",
  },
};

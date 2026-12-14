# ChatHistory

A searchable list of past chat threads, newest first, with resume, New chat and delete.

## When to use

The person needs to find an earlier chat and pick it up. A short fixed list of options: [Listbox](Listbox.md). Starting points on an empty chat: [PromptStarters](PromptStarters.md). It is presentational: the app passes the threads and handles `onOpen`, `onNew` and `onDelete`. See the [decision tree](../decision-tree/index.md).

## Content

A thread `title` is plain text from the chat, so it is shown as written and never as markdown or HTML. An empty title reads "Untitled chat". Times read as "5 minutes ago" in the active locale. `pending` marks a thread that waits for the person's answer ([content guide](../content/index.md)).

## States

- Ready: search, New chat and the list.
- Empty: "No past chats yet", with New chat.
- No results: the search matches no title.
- Loading: a skeleton, announced as loading. New chat stays available.
- Error: an alert, with Try again when `onRetry` is given.
- Deleting: the row asks "Delete this chat?" with Delete and Keep. Nothing is deleted until Delete.

## Accessibility

- The list is one tab stop (roving tabindex), on the open thread or the first one.
- Arrow Up and Down move; Home and End jump; typing letters jumps to the next title that starts with them (reset after half a second); Enter opens; Delete asks to delete; Escape keeps the thread.
- Arrow Down in the search box moves to the list.
- Search filters titles without regard to case and announces the count politely.
- The row delete button is named after its thread and is skipped by Tab; the Delete key reaches it from the keyboard.
- Touch target at least 44px for every row and button; text at least 12px.
- Fades in only when motion is allowed; silent under `prefers-reduced-motion`.

## Consistency

Tokens only, logical properties. Loading and error follow ADR-057 (skeleton, then alert with retry). Nothing is stored: the component keeps no copy of the threads and writes nothing to storage.

## Do and don't

| Do                                           | Don't                                |
| -------------------------------------------- | ------------------------------------ |
| Show newest first and mark threads that wait | Reorder threads by anything but time |
| Ask before deleting, in the row              | Delete on the first press            |
| Send titles to the list as plain text        | Render a title as markdown or HTML   |

## Gaps

Wiring to the stored conversations and the chat page is tracked in #12063.

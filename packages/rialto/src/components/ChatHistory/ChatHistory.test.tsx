import { createRef } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatHistory, type ChatHistoryProps } from "./ChatHistory";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";

const NOW = new Date("2026-12-13T12:00:00Z");
const HOUR = 3_600_000;

const CONVERSATIONS = [
  { id: "a", title: "Move the Chen party", updatedAt: new Date(NOW.getTime() - 5 * HOUR) },
  { id: "b", title: "Patio closures", updatedAt: new Date(NOW.getTime() - 1 * HOUR) },
  { id: "c", title: "Pastry order", updatedAt: new Date(NOW.getTime() - 50 * HOUR), pending: true },
];

function setup(props: Partial<ChatHistoryProps> = {}) {
  const onOpen = vi.fn();
  const onNew = vi.fn();
  const onDelete = vi.fn();
  const utils = render(
    <ChatHistory
      conversations={CONVERSATIONS}
      now={NOW}
      onOpen={onOpen}
      onNew={onNew}
      onDelete={onDelete}
      {...props}
    />
  );
  return { onOpen, onNew, onDelete, ...utils };
}

const rowButtons = () => screen.getAllByRole("button", { name: /^(Move|Patio|Pastry)/ });

describe("ChatHistory", () => {
  it("lists threads newest first by updatedAt", () => {
    setup();
    const titles = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(titles[0]).toContain("Patio closures");
    expect(titles[1]).toContain("Move the Chen party");
    expect(titles[2]).toContain("Pastry order");
  });

  it("renders titles as plain text, never markup", () => {
    setup({
      conversations: [{ id: "x", title: "<img src=x onerror=alert(1)> **bold**", updatedAt: NOW }],
    });
    expect(screen.getByText("<img src=x onerror=alert(1)> **bold**")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("strong")).toBeNull();
  });

  it("marks a thread that waits on an answer", () => {
    setup();
    const row = screen.getByRole("button", { name: /^Pastry order/ });
    expect(within(row).getByText("Waiting for your answer")).toBeInTheDocument();
    expect(screen.getAllByText("Waiting for your answer")).toHaveLength(1);
  });

  it("shows relative time against now", () => {
    setup();
    expect(screen.getByText("1 hour ago")).toBeInTheDocument();
    expect(screen.getByText("2 days ago")).toBeInTheDocument();
  });

  it("flags the open thread with aria-current", () => {
    setup({ activeId: "a" });
    expect(screen.getByRole("button", { name: /^Move the Chen party/ })).toHaveAttribute(
      "aria-current",
      "true"
    );
  });

  it("opens a thread on click", async () => {
    const { onOpen } = setup();
    await userEvent.click(screen.getByRole("button", { name: /^Pastry order/ }));
    expect(onOpen).toHaveBeenCalledWith("c");
  });

  it("calls onNew from the New chat button", async () => {
    const { onNew } = setup();
    await userEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  describe("keyboard", () => {
    it("keeps one tab stop in the list", () => {
      setup();
      const stops = [...rowButtons(), ...screen.getAllByRole("button", { name: /^Delete chat/ })];
      expect(stops.filter((b) => b.getAttribute("tabindex") === "0")).toHaveLength(1);
      expect(rowButtons()[0]).toHaveAttribute("tabindex", "0");
    });

    it("starts the tab stop on the open thread", () => {
      setup({ activeId: "c" });
      expect(screen.getByRole("button", { name: /^Pastry order/ })).toHaveAttribute(
        "tabindex",
        "0"
      );
      expect(screen.getByRole("button", { name: /^Patio closures/ })).toHaveAttribute(
        "tabindex",
        "-1"
      );
    });

    it("moves with Arrow Up and Down without wrapping past the ends", async () => {
      setup();
      const [first, second, third] = rowButtons();
      act(() => {
        first?.focus();
      });
      await userEvent.keyboard("{ArrowDown}");
      expect(second).toHaveFocus();
      expect(second).toHaveAttribute("tabindex", "0");
      expect(first).toHaveAttribute("tabindex", "-1");
      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      expect(third).toHaveFocus();
      await userEvent.keyboard("{ArrowUp}");
      expect(second).toHaveFocus();
    });

    it("jumps with Home and End", async () => {
      setup();
      const [first, , third] = rowButtons();
      act(() => {
        first?.focus();
      });
      await userEvent.keyboard("{End}");
      expect(third).toHaveFocus();
      await userEvent.keyboard("{Home}");
      expect(first).toHaveFocus();
    });

    it("opens the focused thread with Enter", async () => {
      const { onOpen } = setup();
      act(() => {
        rowButtons()[1]?.focus();
      });
      await userEvent.keyboard("{Enter}");
      expect(onOpen).toHaveBeenCalledWith("a");
    });

    it("jumps to the next title starting with the typed letters and resets after 500 ms", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        setup();
        const [patio, move, pastry] = rowButtons();
        act(() => {
          patio?.focus();
        });
        await user.keyboard("pas");
        expect(pastry).toHaveFocus();
        act(() => {
          vi.advanceTimersByTime(600);
        });
        await user.keyboard("m");
        expect(move).toHaveFocus();
      } finally {
        vi.useRealTimers();
      }
    });

    it("repeating a letter steps through every title that starts with it (#15671)", async () => {
      setup();
      const [patio, , pastry] = rowButtons();
      act(() => patio?.focus());
      await userEvent.keyboard("p");
      expect(pastry).toHaveFocus();
      await userEvent.keyboard("p");
      expect(patio).toHaveFocus();
    });

    it("ignores accents when searching", async () => {
      setup({ conversations: [{ id: "x", title: "Réservé pour José", updatedAt: NOW }] });
      await userEvent.type(screen.getByRole("searchbox", { name: "Search chats" }), "jose");
      expect(screen.getByText("Réservé pour José")).toBeInTheDocument();
    });

    it("ignores accents in type-ahead (#14765)", async () => {
      setup({
        conversations: [
          { id: "a", title: "Patio", updatedAt: NOW },
          { id: "e", title: "Événements", updatedAt: NOW },
        ],
      });
      act(() => rowButtons()[0]?.focus());
      await userEvent.keyboard("ev");
      expect(screen.getByRole("button", { name: /^Événements/ })).toHaveFocus();
    });

    it("does not run typeahead from the search box", async () => {
      setup();
      const search = screen.getByRole("searchbox", { name: "Search chats" });
      await userEvent.type(search, "pas");
      expect(search).toHaveFocus();
    });

    it("moves from the search box to the first thread with Arrow Down", async () => {
      setup();
      screen.getByRole("searchbox", { name: "Search chats" }).focus();
      await userEvent.keyboard("{ArrowDown}");
      expect(rowButtons()[0]).toHaveFocus();
    });
  });

  it("describes the Delete key to keyboard users once, on the list", () => {
    setup();
    const list = screen.getByRole("list", { name: "Chat history" });
    expect(list).toHaveAccessibleDescription("Press Delete to remove a chat");
  });

  describe("delete", () => {
    it("asks inline before deleting and calls onDelete only on confirm", async () => {
      const { onDelete } = setup();
      await userEvent.click(screen.getByRole("button", { name: "Delete chat: Patio closures" }));
      expect(onDelete).not.toHaveBeenCalled();
      expect(screen.getByText("Delete this chat?")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Delete" }));
      expect(onDelete).toHaveBeenCalledWith("b");
    });

    it("keeps the thread when the person picks Keep, and returns focus to its row", async () => {
      const { onDelete } = setup();
      await userEvent.click(screen.getByRole("button", { name: "Delete chat: Patio closures" }));
      await userEvent.click(screen.getByRole("button", { name: "Keep" }));
      expect(onDelete).not.toHaveBeenCalled();
      expect(screen.queryByText("Delete this chat?")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Patio closures/ })).toHaveFocus();
    });

    it("starts the confirm with the Delete key and puts focus on Keep", async () => {
      const { onDelete } = setup();
      act(() => {
        rowButtons()[0]?.focus();
      });
      await userEvent.keyboard("{Delete}");
      expect(screen.getByText("Delete this chat?")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Keep" })).toHaveFocus();
      expect(onDelete).not.toHaveBeenCalled();
    });

    it("cancels the confirm with Escape", async () => {
      const { onDelete } = setup();
      act(() => {
        rowButtons()[0]?.focus();
      });
      await userEvent.keyboard("{Delete}{Escape}");
      expect(screen.queryByText("Delete this chat?")).not.toBeInTheDocument();
      expect(onDelete).not.toHaveBeenCalled();
      expect(rowButtons()[0]).toHaveFocus();
    });

    it("moves focus to the next thread after a confirmed delete", async () => {
      const { rerender, onDelete, onOpen, onNew } = setup();
      act(() => {
        rowButtons()[0]?.focus();
      });
      await userEvent.keyboard("{Delete}");
      await userEvent.click(screen.getByRole("button", { name: "Delete" }));
      rerender(
        <ChatHistory
          conversations={CONVERSATIONS.filter((c) => c.id !== "b")}
          now={NOW}
          onOpen={onOpen}
          onNew={onNew}
          onDelete={onDelete}
        />
      );
      expect(screen.getByRole("button", { name: /^Move the Chen party/ })).toHaveFocus();
    });
  });

  describe("search", () => {
    it("filters titles case-insensitively and announces the count politely", async () => {
      setup();
      await userEvent.type(screen.getByRole("searchbox", { name: "Search chats" }), "PA");
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
      const live = screen.getByRole("status");
      expect(live).toHaveAttribute("aria-live", "polite");
      expect(live).toHaveTextContent("3 chats found");
    });

    it("announces a single result in the singular", async () => {
      setup();
      await userEvent.type(screen.getByRole("searchbox", { name: "Search chats" }), "patio");
      expect(screen.getByRole("status")).toHaveTextContent("1 chat found");
      expect(screen.queryByText("Move the Chen party")).not.toBeInTheDocument();
    });

    it("matches the label a row displays, so an untitled thread is found by Untitled", async () => {
      setup({
        conversations: [...CONVERSATIONS, { id: "u", title: "", updatedAt: NOW }],
      });
      await userEvent.type(screen.getByRole("searchbox", { name: "Search chats" }), "untitled");
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
      expect(screen.getByRole("status")).toHaveTextContent("1 chat found");
    });

    it("shows a no-results state when nothing matches", async () => {
      setup();
      await userEvent.type(screen.getByRole("searchbox", { name: "Search chats" }), "zzz");
      expect(screen.queryByRole("list")).not.toBeInTheDocument();
      expect(screen.getAllByText("No chats match your search").length).toBeGreaterThan(0);
    });
  });

  describe("states", () => {
    it("shows an empty state with no threads", () => {
      setup({ conversations: [] });
      expect(screen.getByText("No past chats yet")).toBeInTheDocument();
      expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    });

    it("shows a skeleton announced as loading", () => {
      setup({ state: "loading", conversations: [] });
      expect(screen.getByRole("status", { name: "Loading content" })).toBeInTheDocument();
      expect(screen.queryByRole("list")).not.toBeInTheDocument();
    });

    it("keeps New chat available while loading", () => {
      setup({ state: "loading", conversations: [] });
      expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
    });

    it("shows an error with Try again only when onRetry is given", async () => {
      const onRetry = vi.fn();
      const { unmount } = setup({ state: "error", conversations: [], onRetry });
      expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your chats");
      await userEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(onRetry).toHaveBeenCalledTimes(1);
      unmount();
      setup({ state: "error", conversations: [] });
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });
  });

  it("labels an untitled thread", () => {
    setup({ conversations: [{ id: "x", title: "  ", updatedAt: NOW }] });
    expect(screen.getByRole("button", { name: /^Untitled chat/ })).toBeInTheDocument();
  });

  it("forwards ref and className to the root", () => {
    const ref = createRef<HTMLElement>();
    render(
      <ChatHistory
        ref={ref}
        className="mine"
        conversations={CONVERSATIONS}
        now={NOW}
        onOpen={() => {}}
        onNew={() => {}}
        onDelete={() => {}}
      />
    );
    expect(ref.current).toHaveClass("mine");
  });

  it("reads strings and time from the locale provider", () => {
    render(
      <RialtoLocaleProvider locale="es-MX" messages={esMX}>
        <ChatHistory
          conversations={CONVERSATIONS}
          now={NOW}
          onOpen={() => {}}
          onNew={() => {}}
          onDelete={() => {}}
        />
      </RialtoLocaleProvider>
    );
    expect(screen.getByRole("button", { name: esMX.chatHistoryNew })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: esMX.chatHistorySearch })).toBeInTheDocument();
    expect(screen.getByText("hace 1 hora")).toBeInTheDocument();
    expect(screen.getByRole("list")).toHaveAccessibleDescription(esMX.chatHistoryDeleteHint);
  });
});

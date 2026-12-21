import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { ChatPanel, type ChatPanelProps } from "./ChatPanel";
import type { ChatStreamFn } from "./useChatStream.js";

function lines(...items: unknown[]): AsyncIterable<unknown> {
  return (async function* () {
    yield* items;
  })();
}

/** Each request gets the next turn's lines; the last turn repeats. */
function setup(turns: unknown[][], props: Partial<ChatPanelProps> = {}) {
  let call = 0;
  const stream = vi.fn<ChatStreamFn>(() => lines(...turns[Math.min(call++, turns.length - 1)]!));
  render(
    <ChatPanel
      standalone
      onClose={() => {}}
      api="/api/agent"
      stream={stream}
      domainContext={{ schemas: [] }}
      getAccessToken={() => "token"}
      {...props}
    />
  );
  const user = userEvent.setup();
  const say = async (text: string) => {
    await user.click(screen.getByRole("textbox", { name: /chat input/i }));
    await user.paste(text);
    await user.keyboard("{Enter}");
  };
  const lastUserTurn = () => {
    const body = stream.mock.calls.at(-1)![0].body as {
      messages: { role: string; content: string }[];
    };
    return body.messages.at(-1)!;
  };
  return { stream, user, say, lastUserTurn };
}

describe("ChatPanel starters (#12012)", () => {
  it("renders a Starter object as a card and sends its prompt", async () => {
    const { user, lastUserTurn } = setup([[{ type: "text", content: "ok" }]], {
      suggestions: [
        { label: "Tonight's covers", description: "Who is booked", prompt: "Who is booked?" },
      ],
    });
    await user.click(screen.getByRole("button", { name: /Tonight's covers/ }));
    await waitFor(() => expect(lastUserTurn().content).toBe("Who is booked?"));
  });

  it("accepts a mix of strings and Starter objects", () => {
    setup([[]], { suggestions: ["Seat a walk-in", { label: "Open tables" }] });
    expect(screen.getByRole("button", { name: "Seat a walk-in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open tables" })).toBeInTheDocument();
  });
});

describe("ChatPanel follow-up chips (#12013)", () => {
  const reply = [
    { type: "text", content: "Booked." },
    { type: "suggestions", items: ["Move them to 8pm", "Email the party"] },
  ];

  it("shows chips under the latest reply and sends one as the next turn", async () => {
    const { say, user, lastUserTurn } = setup([reply, [{ type: "text", content: "Done." }]]);
    await say("book a table");
    await user.click(await screen.findByRole("button", { name: "Email the party" }));
    await waitFor(() => expect(lastUserTurn().content).toBe("Email the party"));
  });

  it("clears the chips when the next message is sent", async () => {
    const { say } = setup([reply, [{ type: "text", content: "Done." }]]);
    await say("book a table");
    await screen.findByRole("group", { name: "Suggested next steps" });
    await say("thanks");
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Suggested next steps" })).not.toBeInTheDocument()
    );
  });

  it("ignores an empty or malformed suggestions event", async () => {
    const { say } = setup([
      [
        { type: "text", content: "Hi" },
        { type: "suggestions", items: [] },
        { type: "suggestions", items: "nope" },
      ],
    ]);
    await say("hello");
    expect(await screen.findByText("Hi")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Suggested next steps" })).not.toBeInTheDocument();
  });

  it("keeps at most three chips", async () => {
    const { say } = setup([
      [
        { type: "text", content: "Hi" },
        { type: "suggestions", items: ["a1", "b2", "c3", "d4"] },
      ],
    ]);
    await say("hello");
    const group = await screen.findByRole("group", { name: "Suggested next steps" });
    expect(group.querySelectorAll("button")).toHaveLength(3);
  });
});

describe("ChatPanel choice questions (#12014)", () => {
  const question = {
    type: "question",
    id: "q1",
    prompt: "Which service?",
    options: [
      { value: "lunch", label: "Lunch" },
      { value: "dinner", label: "Dinner" },
    ],
    allowOther: true,
  };

  it("asks the question and sends the answer as the next user turn", async () => {
    const { say, user, lastUserTurn } = setup([
      [{ type: "text", content: "One thing." }, question],
      [{ type: "text", content: "Thanks." }],
    ]);
    await say("book a table");
    await screen.findByRole("group", { name: "Which service?" });
    await user.click(screen.getByRole("radio", { name: "Dinner" }));
    await user.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(lastUserTurn().content).toBe("Dinner"));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Which service?" })).not.toBeInTheDocument()
    );
  });

  it("sends the Other text", async () => {
    const { say, user, lastUserTurn } = setup([[question], [{ type: "text", content: "ok" }]]);
    await say("book");
    await user.click(await screen.findByRole("radio", { name: "Other" }));
    await user.click(screen.getByRole("textbox", { name: "Your answer" }));
    await user.paste("Brunch");
    await user.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(lastUserTurn().content).toBe("Brunch"));
  });

  it("sends Skip as the turn", async () => {
    const { say, user, lastUserTurn } = setup([[question], [{ type: "text", content: "ok" }]]);
    await say("book");
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    await waitFor(() => expect(lastUserTurn().content).toBe("Skip"));
  });

  it("shows one question at a time: the latest wins", async () => {
    const { say } = setup([[question, { ...question, id: "q2", prompt: "Which table?" }]]);
    await say("book");
    expect(await screen.findByRole("group", { name: "Which table?" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Which service?" })).not.toBeInTheDocument();
  });

  it("ignores a malformed question (no options)", async () => {
    const { say } = setup([
      [
        { type: "text", content: "Hi" },
        { ...question, options: [] },
      ],
    ]);
    await say("book");
    expect(await screen.findByText("Hi")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Which service?" })).not.toBeInTheDocument();
  });
});

describe("ChatPanel navigation button (#12619)", () => {
  const reply = [
    { type: "text", content: "Friday is on the Timeline." },
    { type: "navigation", page: "timeline", focusDate: "2026-12-18", label: "Open Friday" },
  ];

  it("shows a button under the latest reply and hands its target to onNavigate on tap", async () => {
    const onNavigate = vi.fn();
    const { say, user } = setup([reply], { onNavigate });
    await say("show me friday");
    const button = await screen.findByRole("button", { name: "Open Friday" });
    expect(onNavigate).not.toHaveBeenCalled();
    await user.click(button);
    expect(onNavigate).toHaveBeenCalledWith({
      page: "timeline",
      focusDate: "2026-12-18",
    });
  });

  it("shows no button when the host gives no onNavigate", async () => {
    const { say } = setup([reply]);
    await say("show me friday");
    await screen.findByText("Friday is on the Timeline.");
    expect(screen.queryByRole("button", { name: "Open Friday" })).not.toBeInTheDocument();
  });

  it("ignores a navigation line with no page or label", async () => {
    const onNavigate = vi.fn();
    const { say } = setup(
      [
        [
          { type: "text", content: "Hi" },
          { type: "navigation", page: "x" },
        ],
      ],
      {
        onNavigate,
      }
    );
    await say("hello");
    await screen.findByText("Hi");
    expect(screen.queryByRole("button", { name: /open/i })).not.toBeInTheDocument();
  });
});

describe("ChatPanel form offer (#12620)", () => {
  const offer = [
    { type: "text", content: "Here is the form." },
    {
      type: "navigation",
      page: "reservations",
      label: "Open new reservation, prefilled",
      form: { id: "newReservation", data: { guestName: "Lee", partySize: "4" } },
    },
  ];

  it("hands the form id and its patch to onNavigate on tap", async () => {
    const onNavigate = vi.fn();
    const { say, user } = setup([offer], { onNavigate });
    await say("book Lee for 4");
    await user.click(
      await screen.findByRole("button", { name: "Open new reservation, prefilled" })
    );
    expect(onNavigate).toHaveBeenCalledWith({
      page: "reservations",
      form: { id: "newReservation", data: { guestName: "Lee", partySize: "4" } },
    });
  });

  it("drops a form whose data is not all strings", async () => {
    const onNavigate = vi.fn();
    const bad = [
      { type: "text", content: "Hm." },
      {
        type: "navigation",
        page: "reservations",
        label: "Open",
        form: { id: "newReservation", data: { partySize: 4 } },
      },
    ];
    const { say, user } = setup([bad], { onNavigate });
    await say("book");
    await user.click(await screen.findByRole("button", { name: "Open" }));
    expect(onNavigate).toHaveBeenCalledWith({ page: "reservations" });
  });
});

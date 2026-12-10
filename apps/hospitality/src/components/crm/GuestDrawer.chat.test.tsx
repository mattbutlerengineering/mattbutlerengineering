import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ChatStreamRequest } from "@mattbutlerengineering/rialto";
import type { Guest } from "@mbe/types";
import { GuestDrawer } from "./GuestDrawer.js";

const auth = { isAuthenticated: true, accessToken: "tok" };
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn(), reportApiError: vi.fn() }));

const streamNDJSON = vi.fn<(request: ChatStreamRequest) => AsyncIterable<unknown>>();
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: ChatStreamRequest) => streamNDJSON(request),
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock("./GuestCard.js", () => ({ GuestCard: () => <div data-testid="guest-card" /> }));

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const GUEST = {
  id: "g1",
  name: "Ana Garcia",
  email: "ana@example.com",
  phone: "+15551234",
  visitCount: 12,
  notes: null,
  tags: [],
  dietaryRestrictions: [],
  venueId: "venue-1",
} as unknown as Guest;

const onSave = vi.fn().mockResolvedValue(undefined);
const onClose = vi.fn();
const props = {
  guest: GUEST,
  open: true,
  onClose,
  onSave,
  guestReservations: [],
  isLoadingHistory: false,
};

const toggle = () => screen.getByRole("button", { name: /fill with chat/i });
const phone = () => screen.getByLabelText("Phone") as HTMLInputElement;
const email = () => screen.getByLabelText("Email") as HTMLInputElement;

async function sendToChat(text: string) {
  const before = streamNDJSON.mock.calls.length;
  fireEvent.change(screen.getByRole("textbox", { name: "Chat input" }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(streamNDJSON.mock.calls.length).toBe(before + 1));
}

function streamPatch(data: Record<string, string>, text = "Done.") {
  streamNDJSON.mockImplementation(async function* () {
    yield { type: "form_patch", patch: { form: "guest", data } };
    yield { type: "text", content: text };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAuthenticated = true;
  streamPatch({});
});

describe("GuestDrawer with the chat off", () => {
  it("keeps the default drawer size and read-only view, with no chat input", () => {
    render(<GuestDrawer {...props} />);
    expect(document.querySelector("[data-rialto-drawer]")).toHaveAttribute(
      "data-rialto-drawer",
      "right-default"
    );
    expect(screen.getByRole("button", { name: "Edit Guest" })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
  });

  it("shows no Fill with chat button when signed out", () => {
    auth.isAuthenticated = false;
    render(<GuestDrawer {...props} />);
    expect(screen.queryByRole("button", { name: /fill with chat/i })).toBeNull();
  });
});

describe("GuestDrawer with the chat on", () => {
  it("pressing Fill with chat in read-only mode enters edit mode, opens the chat and widens", () => {
    render(<GuestDrawer {...props} />);
    fireEvent.click(toggle());
    expect(screen.getByLabelText("Name")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Chat input" })).toBeVisible();
    expect(document.querySelector("[data-rialto-drawer]")).toHaveAttribute(
      "data-rialto-drawer",
      "right-wide"
    );
  });

  it("puts the chat beside the form in two columns only while the chat is on", () => {
    render(<GuestDrawer {...props} />);
    expect(document.querySelector(".twoColumn")).toBeNull();
    fireEvent.click(toggle());
    expect(document.querySelector(".twoColumn")).not.toBeNull();
    expect(document.querySelector(".twoColumn")?.contains(screen.getByLabelText("Name"))).toBe(
      true
    );
    fireEvent.click(toggle());
    expect(document.querySelector(".twoColumn")).toBeNull();
  });

  it("fills the phone and ticks Vegetarian, both marked", async () => {
    streamPatch({ phone: "555 0142", dietaryRestrictions: "vegetarian" });
    render(<GuestDrawer {...props} />);
    fireEvent.click(toggle());
    await sendToChat("Ana's phone is 555 0142, she's vegetarian");

    expect(await screen.findByText("Filled 2 fields")).toBeVisible();
    expect(phone()).toHaveValue("555 0142");
    expect(screen.getByRole("checkbox", { name: "vegetarian" })).toBeChecked();
    expect(screen.getByRole("group", { name: "Phone, filled from chat" })).toBeVisible();
    expect(screen.getByRole("group", { name: /Dietary.*filled from chat/i })).toBeVisible();
  });

  it("rejects a dietary value outside the eight options and ticks nothing", async () => {
    streamPatch({ dietaryRestrictions: "pescatarian" });
    render(<GuestDrawer {...props} />);
    fireEvent.click(toggle());
    await sendToChat("she's pescatarian");
    expect(await screen.findByText(/pescatarian.*not one of the dietary options/)).toBeVisible();
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked();
    expect(screen.queryByRole("group", { name: /filled from chat/ })).toBeNull();
  });

  it("rejects an invalid email and applies none of the patch", async () => {
    streamPatch({ email: "not-an-email", phone: "555 0142" });
    render(<GuestDrawer {...props} />);
    fireEvent.click(toggle());
    await sendToChat("email is not-an-email");
    expect(await screen.findByText(/Please enter a valid email address/)).toBeVisible();
    expect(email()).toHaveValue("ana@example.com");
    expect(phone()).toHaveValue("+15551234");
  });

  it("Cancel edit resets the form, clears the marks, keeps the chat open and says so", async () => {
    streamPatch({ phone: "555 0142", dietaryRestrictions: "vegetarian" });
    render(<GuestDrawer {...props} />);
    fireEvent.click(toggle());
    await sendToChat("phone and vegetarian");
    await screen.findByText("Filled 2 fields");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(phone()).toHaveValue("+15551234"));
    expect(screen.getByRole("checkbox", { name: "vegetarian" })).not.toBeChecked();
    expect(screen.queryByRole("group", { name: /filled from chat/ })).toBeNull();
    expect(screen.queryByText(/Filled \d+ field/)).toBeNull();
    expect(screen.getByRole("textbox", { name: "Chat input" })).toBeVisible();
    expect(screen.getByText(/changes made from chat were discarded/)).toBeVisible();
  });

  it("never saves: only the form-fill turn leaves the drawer until Save is pressed", async () => {
    streamPatch({ phone: "555 0142" });
    render(<GuestDrawer {...props} />);
    fireEvent.click(toggle());
    await sendToChat("phone 555 0142");
    await screen.findByText("Filled 1 field");
    expect(streamNDJSON.mock.calls.map(([request]) => request.url)).toEqual(["/api/gen/form-fill"]);
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![1]).toMatchObject({ phone: "555 0142" });
  });
});

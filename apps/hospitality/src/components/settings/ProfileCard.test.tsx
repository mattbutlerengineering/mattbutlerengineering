import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import type { User } from "@mbe/types";

const signOut = vi.fn();
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ signOut }) }));

const update = vi.fn();
vi.mock("../../hooks/useApiClient.js", () => ({ useApiClient: () => ({ users: { update } }) }));

import { ProfileCard } from "./ProfileCard.js";

const person = {
  id: "user-123",
  name: "Test User",
  email: "test@example.com",
  picture: "https://example.com/photo.jpg",
} as User;

function renderCard() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <ProfileCard user={person} />
      </ToastProvider>
    </QueryClientProvider>
  );
  return userEvent.setup();
}

const nameField = () => screen.getByRole("textbox", { name: "Name" });

describe("ProfileCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    update.mockResolvedValue(person);
  });
  afterEach(() => localStorage.clear());

  it("shows who is signed in, and signs them out", async () => {
    const user = renderCard();
    expect(screen.getByText("Test User")).toBeInTheDocument();
    expect(screen.getByText("test@example.com")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("saves a new name, then closes the form and hands focus back", async () => {
    const user = renderCard();
    await user.click(screen.getByRole("button", { name: "Edit Profile" }));
    expect(nameField()).toHaveValue("Test User");
    expect(nameField()).toHaveFocus();
    await user.clear(nameField());
    await user.type(nameField(), "New Name");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(update).toHaveBeenCalledWith("user-123", {
      name: "New Name",
      picture: "https://example.com/photo.jpg",
    });
    expect(await screen.findByText("Profile updated")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    // Focus moves back on the next frame, which can land after the toast.
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit Profile" })).toHaveFocus());
  });

  it("asks for the picture to be removed when its address is blanked", async () => {
    const user = renderCard();
    await user.click(screen.getByRole("button", { name: "Edit Profile" }));
    await user.clear(screen.getByRole("textbox", { name: /Picture URL/ }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith("user-123", { name: "Test User", picture: null })
    );
  });

  it("will not save a name of only spaces", async () => {
    const user = renderCard();
    await user.click(screen.getByRole("button", { name: "Edit Profile" }));
    await user.clear(nameField());
    await user.type(nameField(), "  ");
    expect(screen.getByText("Name is required")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Changes" })).toBeDisabled();
  });

  it("keeps the edit when a save fails, and says it was not saved", async () => {
    update.mockRejectedValue(
      new ApiClientError(
        { type: "about:blank", title: "Error", status: 500, detail: "Error" },
        "PATCH",
        "/users/user-123"
      )
    );
    const user = renderCard();
    await user.click(screen.getByRole("button", { name: "Edit Profile" }));
    await user.type(nameField(), " Jr");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Changes not saved.");
    expect(nameField()).toHaveValue("Test User Jr");
  });

  it("drops the edit on Cancel", async () => {
    const user = renderCard();
    await user.click(screen.getByRole("button", { name: "Edit Profile" }));
    await user.type(nameField(), " Jr");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Edit Profile" }));
    expect(nameField()).toHaveValue("Test User");
    expect(update).not.toHaveBeenCalled();
  });
});

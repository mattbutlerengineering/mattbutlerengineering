import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SignedInUser } from "./SignedInUser.js";

describe("SignedInUser", () => {
  it("keeps the full name in reach when a long one is cut short (#15201)", () => {
    const email = "a.very.long.address.indeed@restaurant-group.example.com";
    render(<SignedInUser name={email} onSignOut={vi.fn()} />);
    expect(screen.getByText(email)).toHaveAttribute("title", email);
  });

  it("still offers sign out when the account has no name or email", () => {
    render(<SignedInUser name={undefined} onSignOut={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Sign Out" })).toBeInTheDocument();
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });
});

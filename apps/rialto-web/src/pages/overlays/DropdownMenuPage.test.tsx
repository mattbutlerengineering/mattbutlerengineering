import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import { DropdownMenuPage } from "./DropdownMenuPage";

describe("DropdownMenuPage usage example", () => {
  it("gives the overflow trigger a descriptive accessible name", () => {
    render(
      <RialtoProvider theme="dark">
        <ToastProvider>
          <DropdownMenuPage />
        </ToastProvider>
      </RialtoProvider>
    );

    expect(screen.getByRole("button", { name: "Actions for FP1 — Fiorano" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "•••" })).not.toBeInTheDocument();
  });
});

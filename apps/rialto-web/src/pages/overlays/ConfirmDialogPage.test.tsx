import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import { ConfirmDialogPage } from "./ConfirmDialogPage";

describe("ConfirmDialogPage headings", () => {
  it("does not title the variant guidance as a usage example", () => {
    render(
      <RialtoProvider theme="dark">
        <ToastProvider>
          <ConfirmDialogPage />
        </ToastProvider>
      </RialtoProvider>
    );
    expect(screen.queryByRole("heading", { name: /usage example/i })).toBeNull();
    expect(screen.getByRole("heading", { name: /when to use/i })).toBeTruthy();
  });
});

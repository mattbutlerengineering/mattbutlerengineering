import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { chatResourceIcon } from "./chat-resource-icon.js";

const action = (toolName: string) => ({ actionId: "a1", toolName, toolInput: {} });

describe("chatResourceIcon", () => {
  it.each([
    ["create_reservation", "reservation"],
    ["update_table_status", "table"],
    ["add_guest", "guest"],
    ["update_guest", "guest"],
    ["add_guest_note", "guest"],
    ["send_win_back", "guest"],
  ])("draws the %s card with the %s sticker", (toolName, resource) => {
    const { container } = render(<>{chatResourceIcon(action(toolName))}</>);
    expect(container.querySelector("svg")).toHaveAttribute("data-resource", resource);
  });

  it("draws nothing for a tool with no resource", () => {
    expect(chatResourceIcon(action("constructor"))).toBeNull();
  });
});

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RefreshFailedBanner } from "./RefreshFailedBanner.js";

const offline = new Error("offline");

describe("RefreshFailedBanner", () => {
  it("says loaded content may be out of date, and offers a retry", async () => {
    const onRetry = vi.fn();
    render(<RefreshFailedBanner error={offline} data={[]} onRetry={onRetry} />);

    expect(screen.getByRole("alert")).toHaveTextContent("What you see may be out of date.");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it.each([
    ["nothing failed", null, []],
    ["nothing was loaded, so the load error takes the place of the content", offline, undefined],
    ["the thing is gone", Object.assign(new Error("gone"), { statusCode: 404 }), []],
  ])("stays away when %s", (_case, error, data) => {
    const { container } = render(
      <RefreshFailedBanner error={error} data={data} onRetry={() => undefined} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

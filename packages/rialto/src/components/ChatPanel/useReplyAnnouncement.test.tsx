/**
 * Unit tests for useReplyAnnouncement.
 */
import { useLayoutEffect } from "react";
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { useReplyAnnouncement } from "./useReplyAnnouncement";

function Announcer({
  busy,
  progress,
  done,
  onCommit,
}: {
  busy: boolean;
  progress: string;
  done: string;
  onCommit: () => void;
}) {
  const text = useReplyAnnouncement({ busy, progress, done });
  useLayoutEffect(() => {
    onCommit();
  });
  return <div>{text}</div>;
}

describe("useReplyAnnouncement", () => {
  it("announces the done phrase once busy ends, in the same commit as the prop change", () => {
    let commits = 0;
    const onCommit = () => commits++;
    const { rerender, container } = render(
      <Announcer busy progress="Thinking…" done="Table 4 saved" onCommit={onCommit} />
    );
    expect(container.textContent).toBe("Thinking…");

    commits = 0;
    rerender(
      <Announcer busy={false} progress="Thinking…" done="Table 4 saved" onCommit={onCommit} />
    );
    expect(container.textContent).toBe("Table 4 saved");
    expect(commits).toBe(1);
  });

  it("says nothing for a turn stopped before any reply", () => {
    const { container } = render(
      <Announcer busy={false} progress="Thinking…" done="" onCommit={() => {}} />
    );
    expect(container.textContent).toBe("");
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  PENDING_PROMPT_KEY,
  clearPendingPrompt,
  readInterruptedPrompt,
  rememberPendingPrompt,
  resetInterruptedPromptCache,
} from "./pending-prompt.js";

afterEach(() => {
  sessionStorage.clear();
  resetInterruptedPromptCache();
});

describe("pending prompt", () => {
  it("returns the stashed prompt and leaves it for a later load", () => {
    rememberPendingPrompt("a 500-row table of users");
    expect(sessionStorage.getItem(PENDING_PROMPT_KEY)).toBe("a 500-row table of users");
    expect(readInterruptedPrompt()).toBe("a 500-row table of users");
    expect(sessionStorage.getItem(PENDING_PROMPT_KEY)).toBe("a 500-row table of users");
    expect(readInterruptedPrompt()).toBe("a 500-row table of users");
  });

  it("keeps the stash when the page hides before the stream settles", () => {
    rememberPendingPrompt("a 500-row table of users");
    window.dispatchEvent(new Event("pagehide"));
    clearPendingPrompt();
    expect(sessionStorage.getItem(PENDING_PROMPT_KEY)).toBe("a 500-row table of users");
  });

  it("returns null when nothing was stashed", () => {
    expect(readInterruptedPrompt()).toBeNull();
  });

  it("clears a stashed prompt so a finished generation is not restored", () => {
    rememberPendingPrompt("pricing page");
    clearPendingPrompt();
    resetInterruptedPromptCache();
    expect(readInterruptedPrompt()).toBeNull();
  });
});

describe("inside the shell", () => {
  it("ignores a beforeunload that no browser fired, so a finished prompt is still cleared", () => {
    resetInterruptedPromptCache();
    window.__mbeHost = { claimNav: () => null };
    rememberPendingPrompt("a floor plan");

    window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    clearPendingPrompt();
    delete window.__mbeHost;

    expect(window.sessionStorage.getItem(PENDING_PROMPT_KEY)).toBeNull();
  });
});

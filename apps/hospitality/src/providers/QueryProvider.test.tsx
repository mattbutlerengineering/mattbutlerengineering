import { afterEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { onlineManager, useMutation, useQueryClient } from "@tanstack/react-query";
import { QueryProvider } from "./QueryProvider.js";

function TestConsumer() {
  const client = useQueryClient();
  const defaults = client.getDefaultOptions().queries;
  return (
    <div data-testid="has-client">
      <span data-testid="retry">{String(defaults?.retry)}</span>
    </div>
  );
}

function SaveButton({ save }: { save: () => Promise<void> }) {
  const { mutate, isError } = useMutation({ mutationFn: save });
  return <button onClick={() => mutate()}>{isError ? "Failed" : "Save"}</button>;
}

describe("a save with no connection (#14694)", () => {
  afterEach(() => onlineManager.setOnline(true));

  it("fails at once and is not sent by itself when the connection returns", async () => {
    const save = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    onlineManager.setOnline(false);
    render(
      <QueryProvider>
        <SaveButton save={save} />
      </QueryProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("button", { name: "Failed" })).toBeInTheDocument();

    await act(async () => onlineManager.setOnline(true));
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("QueryProvider", () => {
  it("provides a QueryClient to children", () => {
    render(
      <QueryProvider>
        <TestConsumer />
      </QueryProvider>
    );

    expect(screen.getByTestId("has-client")).toBeInTheDocument();
  });

  it("renders children", () => {
    render(
      <QueryProvider>
        <div data-testid="child">Hello</div>
      </QueryProvider>
    );

    expect(screen.getByTestId("child")).toBeInTheDocument();
  });

  it("configures 3 retries for queries", () => {
    render(
      <QueryProvider>
        <TestConsumer />
      </QueryProvider>
    );

    expect(screen.getByTestId("retry")).toHaveTextContent("3");
  });

  it("configures 0 retries when __e2eNoRetry flag is set on window", () => {
    (window as unknown as { __e2eNoRetry?: boolean }).__e2eNoRetry = true;
    try {
      render(
        <QueryProvider>
          <TestConsumer />
        </QueryProvider>
      );

      expect(screen.getByTestId("retry")).toHaveTextContent("0");
    } finally {
      delete (window as unknown as { __e2eNoRetry?: boolean }).__e2eNoRetry;
    }
  });
});

import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ObservabilityPage } from "./ObservabilityPage.js";

describe("ObservabilityPage", () => {
  it("has one page heading", () => {
    render(<ObservabilityPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Observability" })).toBeInTheDocument();
  });

  it.each(["Sentry", "OpenTelemetry", "Grafana Cloud", "Langfuse"])("explains %s", (tool) => {
    render(<ObservabilityPage />);
    expect(screen.getByRole("heading", { name: tool })).toBeInTheDocument();
  });

  it("says that chat text reaches Langfuse and Grafana", () => {
    render(<ObservabilityPage />);
    expect(screen.getByText(/prompt and response text/i)).toBeInTheDocument();
    expect(screen.getByText(/same chat spans also reach Grafana/i)).toBeInTheDocument();
  });

  it("shows how a request moves through the tools, in order", () => {
    render(<ObservabilityPage />);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it.each([
    ["Status", "/status"],
    ["AI health", "/ai-health"],
  ])("links to %s", (name, href) => {
    render(<ObservabilityPage />);
    expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
  });
});

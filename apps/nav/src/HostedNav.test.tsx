import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { engineeringMenu } from "@mbe/site-nav";
import { HostedNav } from "./HostedNav.js";

describe("HostedNav", () => {
  it("builds the menu itself, ignoring the one the app sent", () => {
    render(
      <HostedNav
        currentApp="marketing"
        currentPath="/status"
        menu={{ label: "Stale", items: [] }}
      />
    );
    expect(screen.queryByText("Stale")).not.toBeInTheDocument();
    expect(screen.getAllByText(engineeringMenu("/status").label).length).toBeGreaterThan(0);
  });

  it("shows the app's translated labels", () => {
    render(<HostedNav currentApp="hospitality" labels={{ marketing: "Accueil" }} />);
    expect(screen.getAllByText("Accueil").length).toBeGreaterThan(0);
  });
});

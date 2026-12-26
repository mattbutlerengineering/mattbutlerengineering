import { createRef } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { axe } from "vitest-axe";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";
import { frCA } from "../../i18n/locales/fr-CA";
import { stubMatchMedia } from "../../test/match-media";
import { LoyaltyCard, getVenueMonogram } from "./LoyaltyCard";

stubMatchMedia([]);

describe("getVenueMonogram", () => {
  it("builds up to two uppercase initials from venue name", () => {
    expect(getVenueMonogram("Osteria Rialto")).toBe("OR");
    expect(getVenueMonogram("Bistro")).toBe("B");
    expect(getVenueMonogram("The Golden Fork")).toBe("TG");
    expect(getVenueMonogram("   ")).toBe("•");
  });
});

describe("LoyaltyCard", () => {
  it("renders venue name, monogram fallback, member stats, and procedural pattern", () => {
    const { container } = render(
      <LoyaltyCard
        venueName="Osteria Rialto"
        memberName="Elena Rossi"
        tier="Cellar Club"
        points={2450}
        visits={12}
        memberId="OR-88412"
        pattern="guilloche"
        perks={["Priority patio seating", "Complimentary sommelier pour"]}
      />
    );

    expect(screen.getByRole("group", { name: "Osteria Rialto loyalty card" })).toBeInTheDocument();
    expect(screen.getByText("Osteria Rialto")).toBeInTheDocument();
    expect(screen.getByText("OR")).toBeInTheDocument();
    expect(screen.getByText("Elena Rossi")).toBeInTheDocument();
    expect(screen.getByText("Cellar Club")).toBeInTheDocument();
    expect(screen.getByText("2,450")).toBeInTheDocument();
    expect(screen.getByText("12 visits")).toBeInTheDocument();
    expect(screen.getByText("OR-88412")).toBeInTheDocument();
    expect(screen.getByText("Priority patio seating")).toBeInTheDocument();
    expect(container.querySelector("[data-pattern='guilloche']")).toBeInTheDocument();
  });

  it("falls back to monogram when logoUrl fails to load", () => {
    const { container } = render(
      <LoyaltyCard
        venueName="Harbor Grill"
        logoUrl="https://example.invalid/broken.png"
        memberName="Marcus Hill"
      />
    );

    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    fireEvent.error(img!);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("HG")).toBeInTheDocument();
  });

  it("falls back to monogram when logoUrl is whitespace-only", () => {
    const { container } = render(
      <LoyaltyCard venueName="Harbor Grill" logoUrl="   " memberName="Marcus Hill" />
    );

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("HG")).toBeInTheDocument();
  });

  it("renders a deterministic QR pass code placeholder on the back", () => {
    render(
      <LoyaltyCard
        venueName="Osteria Rialto"
        memberName="Elena Rossi"
        memberId="OR-88412"
        defaultFlipped
      />
    );

    expect(screen.getByRole("img", { name: "Member pass code for OR-88412" })).toBeInTheDocument();
  });

  it("renders localized labels under es-MX and fr-CA providers", () => {
    const { rerender } = render(
      <RialtoLocaleProvider locale="es-MX" messages={esMX}>
        <LoyaltyCard venueName="Casa Sol" memberName="Diego" points={300} visits={3} />
      </RialtoLocaleProvider>
    );
    expect(
      screen.getByRole("group", { name: "Tarjeta de lealtad de Casa Sol" })
    ).toBeInTheDocument();
    expect(screen.getByText("Puntos")).toBeInTheDocument();

    rerender(
      <RialtoLocaleProvider locale="fr-CA" messages={frCA}>
        <LoyaltyCard
          venueName="Maison Nord"
          memberName="Camille"
          points={300}
          visits={1}
          perks={["Accès prioritaire"]}
        />
      </RialtoLocaleProvider>
    );
    expect(
      screen.getByRole("group", { name: "Carte de fidélité de Maison Nord" })
    ).toBeInTheDocument();
    expect(screen.getByText("1 visite")).toBeInTheDocument();
    expect(screen.getByText("Avantages")).toBeInTheDocument();
  });

  it("forwards ref to the root group element", () => {
    const ref = createRef<HTMLDivElement>();
    render(<LoyaltyCard ref={ref} venueName="Bistro" memberName="Alex" />);
    expect(ref.current).toBeInstanceOf(HTMLDivElement);
  });

  it("has no axe violations", async () => {
    const { container } = render(
      <LoyaltyCard
        venueName="Osteria Rialto"
        memberName="Elena Rossi"
        tier="Gold"
        points={1800}
        visits={9}
        memberId="OR-1029"
        perks={["Early table access"]}
      />
    );
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });

  it("omits non-finite points and visits instead of rendering NaN or Infinity", () => {
    render(
      <LoyaltyCard
        venueName="Osteria Rialto"
        memberName="Elena Rossi"
        points={Number.NaN}
        visits={Number.POSITIVE_INFINITY}
      />
    );
    expect(screen.queryByText("NaN")).not.toBeInTheDocument();
    expect(screen.queryByText(/Infinity|∞/)).not.toBeInTheDocument();
  });
});

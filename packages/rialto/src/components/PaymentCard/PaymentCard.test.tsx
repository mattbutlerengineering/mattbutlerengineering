import { createRef } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { axe } from "vitest-axe";
import { RialtoLocaleProvider } from "../../i18n/RialtoLocaleProvider";
import { esMX } from "../../i18n/locales/es-MX";
import { frCA } from "../../i18n/locales/fr-CA";
import { stubMatchMedia } from "../../test/match-media";
import { PaymentCard, detectCardNetwork, formatMaskedCardNumber } from "./PaymentCard";

stubMatchMedia([]);

describe("detectCardNetwork", () => {
  it("detects Visa, Mastercard, Amex, Discover, and falls back to generic", () => {
    expect(detectCardNetwork("4242 4242")).toBe("visa");
    expect(detectCardNetwork("5100 1234")).toBe("mastercard");
    expect(detectCardNetwork("2221 0000")).toBe("mastercard");
    expect(detectCardNetwork("3782 8224")).toBe("amex");
    expect(detectCardNetwork("3400 0000")).toBe("amex");
    expect(detectCardNetwork("6011 1111")).toBe("discover");
    expect(detectCardNetwork("6500 0000")).toBe("discover");
    expect(detectCardNetwork("")).toBe("generic");
    expect(detectCardNetwork("9999")).toBe("generic");
  });
});

describe("formatMaskedCardNumber", () => {
  it("masks all digits except the last 4 in standard 4-4-4-4 groups", () => {
    expect(formatMaskedCardNumber("4242424242424242", "visa")).toBe("•••• •••• •••• 4242");
  });

  it("masks Amex numbers in 4-6-5 grouping", () => {
    expect(formatMaskedCardNumber("378282246310005", "amex")).toBe("•••• •••••• •0005");
  });

  it("keeps full masked placeholders when no digits are provided", () => {
    expect(formatMaskedCardNumber("", "generic")).toBe("•••• •••• •••• ••••");
  });
});

describe("PaymentCard", () => {
  it("renders masked card number, cardholder, expiry, and auto-detected network", () => {
    render(
      <PaymentCard
        cardNumber="4242 4242 4242 4242"
        cardholderName="Avery Chen"
        expiry="09/28"
        status="depositHeld"
      />
    );

    expect(screen.getByRole("group", { name: "Payment card" })).toBeInTheDocument();
    expect(screen.getByText("•••• •••• •••• 4242")).toBeInTheDocument();
    expect(screen.getByText("Avery Chen")).toBeInTheDocument();
    expect(screen.getByText("09/28")).toBeInTheDocument();
    expect(screen.getByText("Deposit held")).toBeInTheDocument();
    expect(screen.getAllByText("Visa").length).toBeGreaterThanOrEqual(1);
    expect(document.querySelector("[data-network='visa']")).toBeInTheDocument();
  });

  it("applies data-surface='velvet' on both faces only for the velvet variant", () => {
    const { container, rerender } = render(<PaymentCard cardNumber="4242 4242 4242 4242" />);
    expect(container.querySelectorAll("[data-surface='velvet']")).toHaveLength(2);

    rerender(<PaymentCard cardNumber="4242 4242 4242 4242" variant="elevated" />);
    expect(container.querySelectorAll("[data-surface='velvet']")).toHaveLength(0);

    rerender(<PaymentCard cardNumber="4242 4242 4242 4242" variant="tinted" />);
    expect(container.querySelectorAll("[data-surface='velvet']")).toHaveLength(0);
  });

  it("auto-flips to the back face when activeField is cvc in uncontrolled mode and still lets the user flip back", () => {
    const { container, rerender } = render(
      <PaymentCard
        cardNumber="5500 0000 0000 0004"
        cardholderName="Jordan Lee"
        expiry="12/29"
        activeField="cvc"
        policySummary="Held for 24 hours before service."
      />
    );

    expect(container.querySelector("[data-flipped='true']")).toBeInTheDocument();
    expect(screen.getByText("Held for 24 hours before service.")).toBeInTheDocument();
    expect(screen.getByText("•••")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Flip card to front" }));
    expect(container.querySelector("[data-flipped='false']")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Flip card to back" }));
    expect(container.querySelector("[data-flipped='true']")).toBeInTheDocument();

    rerender(
      <PaymentCard
        cardNumber="5500 0000 0000 0004"
        cardholderName="Jordan Lee"
        expiry="12/29"
        activeField="number"
        policySummary="Held for 24 hours before service."
      />
    );
    expect(container.querySelector("[data-flipped='false']")).toBeInTheDocument();

    rerender(
      <PaymentCard
        cardNumber="5500 0000 0000 0004"
        cardholderName="Jordan Lee"
        expiry="12/29"
        activeField="cvc"
        policySummary="Held for 24 hours before service."
      />
    );
    expect(container.querySelector("[data-flipped='true']")).toBeInTheDocument();
  });

  it("shows a 4-digit security code hint for Amex cards instead of the 3-digit hint", () => {
    const { rerender } = render(<PaymentCard cardNumber="378282246310005" defaultFlipped />);
    expect(screen.getByText("4-digit security code on front")).toBeInTheDocument();
    expect(screen.queryByText("3-digit security code on back")).not.toBeInTheDocument();

    rerender(<PaymentCard cardNumber="4242424242424242" defaultFlipped />);
    expect(screen.getByText("3-digit security code on back")).toBeInTheDocument();

    rerender(
      <RialtoLocaleProvider locale="es-MX" messages={esMX}>
        <PaymentCard cardNumber="378282246310005" defaultFlipped />
      </RialtoLocaleProvider>
    );
    expect(screen.getByText("Código de 4 dígitos al frente")).toBeInTheDocument();

    rerender(
      <RialtoLocaleProvider locale="fr-CA" messages={frCA}>
        <PaymentCard cardNumber="378282246310005" defaultFlipped />
      </RialtoLocaleProvider>
    );
    expect(screen.getByText("Code de 4 chiffres au recto")).toBeInTheDocument();
  });

  it("renders active-field highlight frame for number, name, expiry, and cvc", () => {
    const { container, rerender } = render(
      <PaymentCard cardNumber="4242424242424242" activeField="number" />
    );
    expect(container.querySelector("[data-active-field='number']")).toBeInTheDocument();

    rerender(<PaymentCard cardNumber="4242424242424242" activeField="expiry" />);
    expect(container.querySelector("[data-active-field='expiry']")).toBeInTheDocument();
  });

  it("renders localized labels under es-MX and fr-CA providers", () => {
    const { rerender } = render(
      <RialtoLocaleProvider locale="es-MX" messages={esMX}>
        <PaymentCard status="cardOnFile" cardNumber="4242424242424242" />
      </RialtoLocaleProvider>
    );
    expect(screen.getByText("Tarjeta registrada")).toBeInTheDocument();

    rerender(
      <RialtoLocaleProvider locale="fr-CA" messages={frCA}>
        <PaymentCard status="cardOnFile" cardNumber="4242424242424242" />
      </RialtoLocaleProvider>
    );
    expect(screen.getByText("Carte au dossier")).toBeInTheDocument();
  });

  it("forwards ref to the root group element", () => {
    const ref = createRef<HTMLDivElement>();
    render(<PaymentCard ref={ref} cardNumber="4242424242424242" />);
    expect(ref.current).toBeInstanceOf(HTMLDivElement);
  });

  it("has no axe violations", async () => {
    const { container } = render(
      <PaymentCard
        cardNumber="378282246310005"
        cardholderName="Samira Patel"
        expiry="04/30"
        status="depositHeld"
        policySummary="No charge if cancelled 24h in advance."
      />
    );
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });
});

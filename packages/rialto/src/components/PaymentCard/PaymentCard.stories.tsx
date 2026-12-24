import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaymentCard, type PaymentCardProps } from "./PaymentCard";

type PaymentCardField = NonNullable<PaymentCardProps["activeField"]>;

const meta: Meta<typeof PaymentCard> = {
  title: "Data Display/PaymentCard",
  component: PaymentCard,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  argTypes: {
    variant: { control: "radio", options: ["velvet", "elevated", "tinted"] },
    network: {
      control: "select",
      options: [undefined, "visa", "mastercard", "amex", "discover", "generic"],
    },
    status: {
      control: "select",
      options: [undefined, "active", "depositHeld", "cardOnFile", "expired"],
    },
    activeField: {
      control: "select",
      options: [null, "number", "name", "expiry", "cvc"],
    },
  },
  args: {
    cardNumber: "4242 4242 4242 4242",
    cardholderName: "Avery Chen",
    expiry: "09/28",
    status: "depositHeld",
    variant: "velvet",
    policySummary: "No charge if cancelled 24 hours before seating.",
    tilt: true,
    showFlipButton: true,
  },
};

export default meta;
type Story = StoryObj<typeof PaymentCard>;

export const Default: Story = {};

export const ElevatedCardOnFile: Story = {
  args: {
    cardNumber: "5500 0000 0000 0004",
    cardholderName: "Jordan Lee",
    expiry: "12/29",
    status: "cardOnFile",
    variant: "elevated",
  },
};

export const AmexTinted: Story = {
  args: {
    cardNumber: "3782 822463 10005",
    cardholderName: "Samira Patel",
    expiry: "04/30",
    status: "active",
    variant: "tinted",
  },
};

export const BackFaceCvc: Story = {
  args: {
    activeField: "cvc",
    defaultFlipped: true,
  },
};

function InteractiveFieldDemo() {
  const [activeField, setActiveField] = useState<PaymentCardField | null>("number");
  const [cardNumber, setCardNumber] = useState("4242 4242 4242 4242");
  const [cardholderName, setCardholderName] = useState("Avery Chen");
  const [expiry, setExpiry] = useState("09/28");
  const [cvc, setCvc] = useState("482");

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--rialto-space-md)",
        alignItems: "center",
        minInlineSize: "340px",
      }}
    >
      <PaymentCard
        cardNumber={cardNumber}
        cardholderName={cardholderName}
        expiry={expiry}
        cvc={cvc}
        status="depositHeld"
        activeField={activeField}
        policySummary="Held for 24 hours before service."
      />
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: "var(--rialto-space-xs)",
          inlineSize: "100%",
        }}
      >
        <input
          aria-label="Card number preview"
          value={cardNumber}
          onFocus={() => setActiveField("number")}
          onBlur={() => setActiveField(null)}
          onChange={(e) => setCardNumber(e.target.value)}
          style={{ gridColumn: "1 / -1", padding: "var(--rialto-space-xs)" }}
        />
        <input
          aria-label="Cardholder name preview"
          value={cardholderName}
          onFocus={() => setActiveField("name")}
          onBlur={() => setActiveField(null)}
          onChange={(e) => setCardholderName(e.target.value)}
          style={{ gridColumn: "1 / -1", padding: "var(--rialto-space-xs)" }}
        />
        <input
          aria-label="Expiry preview"
          value={expiry}
          onFocus={() => setActiveField("expiry")}
          onBlur={() => setActiveField(null)}
          onChange={(e) => setExpiry(e.target.value)}
          style={{ padding: "var(--rialto-space-xs)" }}
        />
        <input
          aria-label="CVC preview"
          value={cvc}
          onFocus={() => setActiveField("cvc")}
          onBlur={() => setActiveField(null)}
          onChange={(e) => setCvc(e.target.value)}
          style={{ padding: "var(--rialto-space-xs)" }}
        />
      </div>
    </div>
  );
}

export const InteractiveFieldPreview: Story = {
  render: () => <InteractiveFieldDemo />,
};

import type { CSSProperties } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LoyaltyCard } from "./LoyaltyCard";

const meta: Meta<typeof LoyaltyCard> = {
  title: "Data Display/LoyaltyCard",
  component: LoyaltyCard,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  argTypes: {
    pattern: { control: "radio", options: ["guilloche", "arch", "lattice", "contour"] },
  },
  args: {
    venueName: "Osteria Rialto",
    memberName: "Elena Rossi",
    tier: "Cellar Club",
    points: 2450,
    visits: 12,
    memberId: "OR-88412",
    pattern: "guilloche",
    perks: ["Priority patio seating", "Complimentary sommelier pour"],
    tilt: true,
    showFlipButton: true,
  },
};

export default meta;
type Story = StoryObj<typeof LoyaltyCard>;

export const Default: Story = {};

export const BackFace: Story = {
  args: {
    defaultFlipped: true,
  },
};

export const VenueThemes: Story = {
  render: () => {
    const verdigrisTheme = {
      "--rialto-accent": "var(--rialto-verdigris)",
      "--rialto-accent-muted": "var(--rialto-verdigris-muted)",
      "--rialto-text-on-accent": "var(--rialto-verdigris-text-on)",
    } as CSSProperties;

    const plumTheme = {
      "--rialto-accent": "var(--rialto-plum)",
      "--rialto-accent-muted": "var(--rialto-plum-muted)",
      "--rialto-text-on-accent": "var(--rialto-plum-text-on)",
    } as CSSProperties;

    return (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
          gap: "var(--rialto-space-lg)",
          inlineSize: "min(760px, 90vw)",
        }}
      >
        <LoyaltyCard
          venueName="Osteria Rialto"
          memberName="Elena Rossi"
          tier="Cellar Club"
          points={2450}
          visits={12}
          memberId="OR-88412"
          pattern="guilloche"
          perks={["Priority patio seating"]}
        />
        <div style={verdigrisTheme}>
          <LoyaltyCard
            venueName="Harbor Oyster Bar"
            memberName="Marcus Hill"
            tier="Harbor Key"
            points={1380}
            visits={7}
            memberId="HOB-4410"
            pattern="contour"
            perks={["Early raw bar access"]}
          />
        </div>
        <div style={plumTheme}>
          <LoyaltyCard
            venueName="Bistro Lumière"
            memberName="Camille Laurent"
            tier="Patron"
            points={4120}
            visits={21}
            memberId="BL-0921"
            pattern="arch"
            perks={["Chef's counter priority"]}
          />
        </div>
        <LoyaltyCard
          venueName="Corte Vecchio"
          memberName="Diego Morales"
          tier="Member"
          points={640}
          visits={3}
          memberId="CV-1180"
          pattern="lattice"
          perks={["Complimentary espresso"]}
        />
      </div>
    );
  },
};

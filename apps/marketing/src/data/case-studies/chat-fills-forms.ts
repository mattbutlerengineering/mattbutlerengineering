/**
 * Every word on /work/chat-fills-forms. Edit the prose here; the page only lays it out.
 */

const REPO = "https://github.com/mattbutlerengineering/mattbutlerengineering/blob/main";

export interface CraftTopic {
  readonly id: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  /** The file in the repo that keeps this true. */
  readonly guard: { readonly label: string; readonly href: string };
}

export const CASE_STUDY = {
  title: "Chat that fills the form",
  summary:
    "Say “6 for the Garcias Friday at 7, window” and watch the reservation form fill itself. You check it, then you press save.",
  facts: [
    {
      label: "My role",
      value: "Brief, product and design calls, review. AI agents wrote the code.",
    },
    { label: "When", value: "Brief on November 30, live on December 1, 2026." },
    { label: "Built with", value: "React, TypeScript, Rialto, Fastify, a low-cost model." },
  ],
  image: {
    src: "/work/chat-fills-forms/new-reservation.png",
    width: 2048,
    height: 1528,
    alt: "The new reservation dialog with chat beside it. One typed sentence has filled the guest name, date, start time and party size, and each is marked “Filled from chat”. The Create Reservation button is still unpressed.",
    caption: "The real dialog, with sample data and a scripted model reply.",
  },
  problem: {
    heading: "The problem",
    paragraphs: [
      "A host takes a booking while the dining room is busy. They already know what they want: six people, the Garcias, Friday at seven, by the window.",
      "The form makes them turn that sentence into five fields, one at a time. Saying the outcome is easier than configuring it.",
    ],
  },
  shaping: {
    heading: "Shaping it",
    paragraphs: [
      "The onboarding wizard already filled its steps from a chat. The question was how far to take that pattern onto the forms staff use during service.",
      "I chose four forms: new reservation, walk-in, edit reservation and guest. The rules I held it to:",
    ],
    points: [
      "The chat never saves. The form’s own button is the only write.",
      "When two guests match a name, the chat is told to ask, not guess.",
      "Every filled field is marked, and typing over a value removes the mark.",
      "A value the form would reject is not applied, and the chat says why.",
      "The form always works without the chat.",
    ],
  },
  cuts: [
    "Cut: saving from chat, even behind a confirm step. A confirm that appears every time gets clicked without reading.",
    "Cut: one app-wide chat that opens the right form. It is a bigger bet, and it needed the per-form version first.",
    "Cut: menu, table and floor plan forms, until the pattern held on reservations.",
  ],
  building: {
    heading: "Building it",
    paragraphs: [
      "Three milestones, each one deployable. First the new-reservation dialog, because it carried the demo sentence. Then the other three forms. Then the work to make it ready: translations, phone layout, and proof that a chat turn never writes.",
      "The end-to-end run on the last milestone caught a real phone-layout bug before it merged. The two earlier milestones merged without that run being read. The lesson: read it before every merge.",
    ],
  },
  craft: {
    heading: "The craft that usually gets skipped",
    topics: [
      {
        id: "locales",
        heading: "Four locales",
        paragraphs: [
          "The app ships in US English, British English, Mexican Spanish and Canadian French. A test checks that the Spanish and French catalogs have exactly the same keys and placeholders as US English.",
          "That audit caught two voice errors. One Spanish line said huésped where the product says invitado. One French example used tu instead of vous.",
        ],
        guard: {
          label: "Guarded by the catalog test",
          href: `${REPO}/apps/hospitality/src/i18n/form-chat-catalogs.test.ts`,
        },
      },
      {
        id: "accessibility",
        heading: "Accessibility",
        paragraphs: [
          "Opening the chat moves focus to the input, and closing it moves focus back to the button. The first Escape closes only the chat. The second closes the form, so one key press cannot throw away a filled booking.",
          "A Review action moves focus to the first filled field. Status changes are announced to screen readers.",
        ],
        guard: {
          label: "Guarded by the panel tests",
          href: `${REPO}/apps/hospitality/src/components/form-chat/FormChatPanel.test.tsx`,
        },
      },
      {
        id: "wrong",
        heading: "When the chat is wrong",
        paragraphs: [
          "Ask for a time with no open slot and nothing fills. The chat names the open times instead. Ask for a booking to end before it starts and the form’s own check refuses it.",
          "If the stream fails or the daily cost ceiling is reached, the chat steps aside with one line and the form stays editable.",
        ],
        guard: {
          label: "Guarded by the no-write safety spec",
          href: `${REPO}/apps/hospitality/e2e/form-chat-safety.spec.ts`,
        },
      },
      {
        id: "motion",
        heading: "Reduced motion",
        paragraphs: [
          "The “filled from chat” mark does not animate. It is a tinted ground and a glow ring, so it looks the same whether or not someone has asked for less motion.",
          "Where Rialto does animate, components take their motion from shared presets that respect that setting.",
        ],
        guard: {
          label: "Guarded by the motion decision record",
          href: `${REPO}/docs/adr/ADR-025-motion-presets-through-context.md`,
        },
      },
      {
        id: "theming",
        heading: "Light and dark",
        paragraphs: [
          "The mark, the panel and the fields use design tokens for color, spacing and radius. None of it has its own dark theme, because the tokens carry it.",
        ],
        guard: {
          label: "Guarded by the form control token test",
          href: `${REPO}/packages/rialto/src/components/form-control-tokens.test.ts`,
        },
      },
    ] satisfies readonly CraftTopic[],
  },
  status: {
    heading: "Where it stands",
    paragraphs: [
      "It is live for signed-in venue staff, and the pattern has since spread to the availability forms. It has no real venue users yet, so I have no usage numbers to show.",
      "The live model test I meant to run before building is still open, and so is the cost per filled form. I chose to build and test in production instead. Next time I would run the two-day spike first.",
    ],
  },
  links: [
    { label: "Try the agent run review prototype", href: "/rialto/examples/agent-run-review" },
    {
      label: "Read the agent design guide behind these rules",
      href: "/rialto/components/agent-design-guide",
    },
    { label: "Open the hospitality app", href: "/hospitality/?ref=marketing" },
  ],
} as const;

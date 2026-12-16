import { REPO_STATS } from "./repo-stats.js";

export interface Project {
  title: string;
  description: string;
  /** The technologies actually used to build it, rendered inline on the card. */
  stack: readonly string[];
  href?: string; // undefined = no live link
  /** Set for a page on this site: the link says this and opens in the same tab. */
  cta?: string;
}

/**
 * A short, demonstrative prompt for the Gen playground deep link — showcases
 * breadth by asking for several distinct component types in one generation.
 */
const GEN_DEMO_PROMPT =
  "A pricing card with a heading, a description, a badge, and a primary button";

export const PROJECTS: Project[] = [
  {
    title: "Chat that fills the form",
    description:
      "How I designed a chat that fills reservation forms and leaves the save to a person, " +
      "including what I cut and the craft behind it.",
    stack: ["Case study", "React", "Rialto", "AI interaction design"],
    href: "/work/chat-fills-forms",
    cta: "Read the case study",
  },
  {
    title: "Review an agent's run",
    description:
      "An interactive prototype: read the plan, watch the steps, edit the changes, apply and undo. " +
      "Scripted, so nothing calls a model.",
    stack: ["Prototype", "React", "Rialto", "AI interaction design"],
    href: "/rialto/examples/agent-run-review",
    cta: "Try the prototype",
  },
  {
    title: "Rialto Design System",
    description:
      `A precision component library with ${REPO_STATS.rialtoComponents} components built on a warm neutral token system. ` +
      "Every surface, radius, shadow, and motion value is tokenized — components compose, not collide.",
    stack: ["React", "TypeScript", "Vite", "Framer Motion", "CSS Modules"],
    // Links to the showcase landing page, which matches the "View live" label
    // and orients a first-time visitor before they pick an example.
    href: "/rialto",
  },
  {
    title: "Hospitality Platform",
    description:
      "A full-stack restaurant management app with Auth0 authentication, dark mode, " +
      "offline-capable PWA support, and route-level code splitting. Built on the Rialto design system.",
    stack: ["React", "Fastify", "Prisma", "PostgreSQL", "Auth0", "PWA"],
    // ?ref=marketing lets LoginGate show a "you came from the portfolio site"
    // tagline — the app is fully auth-gated, so this is the only context a
    // visitor from this card can carry through to the login screen.
    href: "/hospitality/?ref=marketing",
  },
  {
    title: "Gen Playground",
    description:
      "An AI-assisted UI generator that streams Rialto component trees from a plain-English " +
      "prompt, backed by a validated JSON spec format with live preview, history, and sharing.",
    stack: ["React", "TypeScript", "Fastify", "JSON Schema", "Zod"],
    href: `/gen/?prompt=${encodeURIComponent(GEN_DEMO_PROMPT)}`,
  },
];

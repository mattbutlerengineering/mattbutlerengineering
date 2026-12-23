import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Stack, Text } from "@mattbutlerengineering/rialto";
import { CompositionNote, ExamplePageLayout } from "./ExamplePageLayout";
import styles from "./ReservationKanbanExamplePage.module.css";

/* ── Domain ──────────────────────────────────── */

export type ReservationStage = "pre-arrival" | "in-progress" | "checkout";

export interface KanbanCard {
  id: string;
  guest: string;
  room: string;
  date: string;
  party: number;
  stage: ReservationStage;
}

interface StageMeta {
  id: ReservationStage;
  label: string;
  badgeVariant: "neutral" | "accent" | "success";
}

/** Column order + display metadata — the single source of truth for stage sequencing. */
export const STAGES: StageMeta[] = [
  { id: "pre-arrival", label: "Pre-Arrival", badgeVariant: "neutral" },
  { id: "in-progress", label: "In Progress", badgeVariant: "accent" },
  { id: "checkout", label: "Checkout", badgeVariant: "success" },
];

/* ── Fixture data (no service calls) ─────────── */

export const KANBAN_CARDS: KanbanCard[] = [
  {
    id: "RES-2001",
    guest: "Elena Marchetti",
    room: "Suite 402",
    date: "Mar 23",
    party: 2,
    stage: "pre-arrival",
  },
  {
    id: "RES-2002",
    guest: "James Whitfield",
    room: "Deluxe 218",
    date: "Mar 24",
    party: 1,
    stage: "pre-arrival",
  },
  {
    id: "RES-2003",
    guest: "Amara Okonkwo",
    room: "Standard 115",
    date: "Mar 25",
    party: 3,
    stage: "pre-arrival",
  },
  {
    id: "RES-2004",
    guest: "Luca Ferreira",
    room: "Suite 510",
    date: "Mar 20",
    party: 2,
    stage: "in-progress",
  },
  {
    id: "RES-2005",
    guest: "Sophie Laurent",
    room: "Deluxe 307",
    date: "Mar 21",
    party: 4,
    stage: "in-progress",
  },
  {
    id: "RES-2006",
    guest: "Tariq Al-Rashid",
    room: "Standard 208",
    date: "Mar 19",
    party: 2,
    stage: "in-progress",
  },
  {
    id: "RES-2007",
    guest: "Mei Lin Chen",
    room: "Suite 401",
    date: "Mar 18",
    party: 2,
    stage: "checkout",
  },
  {
    id: "RES-2008",
    guest: "Oliver Brandt",
    room: "Deluxe 220",
    date: "Mar 17",
    party: 1,
    stage: "checkout",
  },
  {
    id: "RES-2009",
    guest: "Nadia Petrova",
    room: "Standard 118",
    date: "Mar 16",
    party: 2,
    stage: "checkout",
  },
];

/* ── Pure data transforms (exported for direct testing) ─────────── */

/** The stage that follows `stage`, or `null` when it is already the last column. */
export function nextStageId(stage: ReservationStage): ReservationStage | null {
  const index = STAGES.findIndex((s) => s.id === stage);
  return STAGES[index + 1]?.id ?? null;
}

/** Advance one card to the following stage; a card already in the last stage is unchanged. */
export function moveCardToNextStage(cards: KanbanCard[], id: string): KanbanCard[] {
  return cards.map((card) => {
    if (card.id !== id) return card;
    const next = nextStageId(card.stage);
    return next ? { ...card, stage: next } : card;
  });
}

/** Subset of cards currently sitting in `stage`, in fixture order. */
export function cardsByStage(cards: KanbanCard[], stage: ReservationStage): KanbanCard[] {
  return cards.filter((card) => card.stage === stage);
}

/** Cards in column-major board order: Pre-Arrival, then In Progress, then Checkout. */
function cardsInBoardOrder(cards: KanbanCard[]): KanbanCard[] {
  return STAGES.flatMap((stage) => cardsByStage(cards, stage.id));
}

export type KanbanFocusTarget = { id: string; kind: "button" | "card" };

/**
 * Where keyboard focus should land after `movedId` advances.
 *
 * Follow the card while it still has a move button, so a keyboard user can
 * send the same reservation through the pipeline. Once the card reaches
 * Checkout the button unmounts; parking focus on the card (`tabIndex={-1}`)
 * would sit at the end of the board, and the next Tab would skip every
 * remaining move button and land on the footer. Hand focus to the next
 * unfinished card instead. When none remain, keep focus on the arrived card.
 */
export function focusTargetAfterMove(
  previousCards: KanbanCard[],
  movedId: string
): KanbanFocusTarget {
  const nextCards = moveCardToNextStage(previousCards, movedId);
  const moved = nextCards.find((card) => card.id === movedId);
  if (!moved) return { id: movedId, kind: "card" };
  if (nextStageId(moved.stage)) return { id: movedId, kind: "button" };

  const order = cardsInBoardOrder(previousCards).map((card) => card.id);
  const start = order.indexOf(movedId);
  const remaining = new Set(
    nextCards.filter((card) => nextStageId(card.stage)).map((card) => card.id)
  );
  if (start >= 0) {
    for (let step = 1; step <= order.length; step += 1) {
      const id = order[(start + step) % order.length];
      if (id && remaining.has(id)) return { id, kind: "button" };
    }
  }
  return { id: movedId, kind: "card" };
}

/* ── Source snippet + composition notes ──────── */

const SOURCE_JSX = `import { Card, Badge, Button, Stack, Text } from "@mattbutlerengineering/rialto";

// Local fixture — no service calls, no drag-and-drop dependency
const columnCards = cardsByStage(cards, stage.id);
const next = nextStageId(card.stage);

<Card>
  <Text variant="label">{card.guest}</Text>
  <Text variant="caption" color="secondary">{card.room} · {card.date}</Text>
  {next && (
    <Button size="sm" variant="ghost" onClick={() => setCards((prev) => moveCardToNextStage(prev, card.id))}>
      Move to next stage →
    </Button>
  )}
</Card>`;

const COMPOSITION_NOTES: ReactNode = (
  <>
    <CompositionNote>
      Three columns — Pre-Arrival, In-Progress, Checkout — are rendered from one fixture array
      filtered by <code>stage</code>. A card moves forward through the pipeline by reassigning its{" "}
      <code>stage</code> field, a pure transform that returns a new array rather than mutating rows.
    </CompositionNote>
    <CompositionNote>
      No drag-and-drop library is used. Rialto has no card-reorder primitive today, so each card
      exposes a click-based &ldquo;Move to next stage &rarr;&rdquo; action instead — the last column
      has no forward action, since checkout is the end of the lifecycle.
    </CompositionNote>
  </>
);

/* ── Card component ──────────────────────────── */

function focusWithRing(el: HTMLElement) {
  try {
    el.focus({ focusVisible: true });
  } catch {
    el.focus();
  }
}

function KanbanCardItem({
  card,
  onAdvance,
}: {
  card: KanbanCard;
  onAdvance: (id: string) => void;
}) {
  const next = nextStageId(card.stage);
  return (
    <div
      className={styles.cardTarget}
      data-kanban-card={card.id}
      // The move button is the tab stop while the card can still advance.
      // Checkout has no button, so the card itself can take focus when it is
      // the last unfinished reservation to arrive.
      tabIndex={next ? undefined : -1}
    >
      <Card className={styles.card}>
        <Stack gap="xs">
          <Text variant="label">{card.guest}</Text>
          <Text variant="caption" color="secondary">
            {card.room} · {card.date}
          </Text>
          <Badge variant="neutral" size="sm">
            {card.party} {card.party === 1 ? "guest" : "guests"}
          </Badge>
          {next && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Move to next stage → ${card.guest}`}
              onClick={() => onAdvance(card.id)}
            >
              Move to next stage →
            </Button>
          )}
        </Stack>
      </Card>
    </div>
  );
}

/* ── Page component ──────────────────────────── */

export function ReservationKanbanExamplePage() {
  const [cards, setCards] = useState<KanbanCard[]>(KANBAN_CARDS);
  const [announcement, setAnnouncement] = useState("");
  const boardRef = useRef<HTMLDivElement>(null);
  const pendingFocusRef = useRef<KanbanFocusTarget | null>(null);

  const handleAdvance = (id: string) => {
    const card = cards.find((item) => item.id === id);
    const next = card ? nextStageId(card.stage) : null;
    if (card && next) {
      pendingFocusRef.current = focusTargetAfterMove(cards, id);
      const label = STAGES.find((stage) => stage.id === next)?.label ?? next;
      setAnnouncement(`${card.guest} moved to ${label}.`);
    }
    setCards((prev) => moveCardToNextStage(prev, id));
  };

  // The button that was activated unmounts with the card's old column. Put
  // focus on the card's new button, the next unfinished card at checkout, or
  // the arrived card once every reservation is done.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target || !boardRef.current) return;
    pendingFocusRef.current = null;
    const cardEl = boardRef.current.querySelector<HTMLElement>(
      `[data-kanban-card="${CSS.escape(target.id)}"]`
    );
    if (!cardEl) return;
    if (target.kind === "button") {
      const button = cardEl.querySelector<HTMLButtonElement>("button");
      focusWithRing(button ?? cardEl);
      return;
    }
    focusWithRing(cardEl);
  }, [cards]);

  return (
    <ExamplePageLayout
      name="Reservation Kanban"
      description="Workflow board tracking reservations across pre-arrival, in-progress, and checkout stages"
      sourceJsx={SOURCE_JSX}
      compositionNotes={COMPOSITION_NOTES}
    >
      <div ref={boardRef}>
        <div className={styles.live} role="status">
          {announcement}
        </div>
        <div className={styles.board}>
          {STAGES.map((stage) => {
            const columnCards = cardsByStage(cards, stage.id);
            return (
              <div key={stage.id} className={styles.column} aria-label={stage.label}>
                <div className={styles.columnHeader}>
                  <Text variant="label" color="primary">
                    {stage.label}
                  </Text>
                  <Badge variant={stage.badgeVariant} size="sm">
                    {columnCards.length}
                  </Badge>
                </div>
                <Stack gap="sm">
                  {columnCards.map((card) => (
                    <KanbanCardItem key={card.id} card={card} onAdvance={handleAdvance} />
                  ))}
                </Stack>
              </div>
            );
          })}
        </div>
      </div>
    </ExamplePageLayout>
  );
}

ReservationKanbanExamplePage.displayName = "ReservationKanbanExamplePage";

# Feedback

Tell the user what is happening, what happened, and what to do next, through the right surface.

## When to use

After any action with a result, and while anything loads. Routing by priority is in [feedback routing](../quick-reference/feedback-routing.md); this page is how the surfaces combine on a screen. The product-wide decision is [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md).

## Components

`Skeleton`, `Progress`, `Toast`, `Alert`, `Banner`, `EmptyState`, `ErrorBoundary`. Which one: the "Tell the user something" group of the [decision tree](../decision-tree/index.md).

## Anatomy

| Moment                     | Surface                             |
| -------------------------- | ----------------------------------- |
| Loading a region           | `Skeleton` in the content's shape   |
| Loading with known length  | `Progress`                          |
| Action succeeded           | `Toast`                             |
| Action failed in a region  | `Alert` in that region              |
| Problem for the whole page | `Banner` at the top                 |
| Offline                    | `Banner`, with what still works     |
| Nothing here yet           | `EmptyState`                        |
| A render crash             | `ErrorBoundary` fallback with retry |

## States

Every surface needs its loading, success, error and empty state decided before it is built. An error never replaces known good content when the old content is still true.

## Accessibility

- Toasts and alerts announce through live regions; errors that block use the assertive one.
- A toast never carries the only copy of an error; mirror it where it can be re-read.
- Reduced motion: no motion beyond an opacity fade; skeleton shimmer stops.
- Wording: [message templates](../content/message-templates.md).

## Do and don't

| Do                                      | Don't                                      |
| --------------------------------------- | ------------------------------------------ |
| Show a skeleton shaped like the content | A page-wide spinner that blocks other work |
| Keep an error beside what failed        | Toast an error that needs a fix            |
| Say what still works when offline       | `Network error`                            |
| One banner at a time per page           | Stack three banners                        |

## Worked example

```tsx
import { Alert, EmptyState, Skeleton, Stack, useToast } from "@mattbutlerengineering/rialto";

type State = "loading" | "error" | "empty" | "ready";

export function ShiftNotes({
  state,
  notes,
  save,
}: {
  state: State;
  notes: string[];
  save: () => Promise<void>;
}) {
  const { toast } = useToast();

  if (state === "loading") return <Skeleton />;
  if (state === "error") {
    return (
      <Alert variant="error" title="Couldn't load shift notes">
        Check your connection and try again.
      </Alert>
    );
  }
  if (state === "empty") {
    return <EmptyState heading="No shift notes yet" description="Notes you add appear here." />;
  }

  return (
    <Stack gap="sm">
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
      <button
        type="button"
        onClick={async () => {
          await save();
          toast({ title: "Notes saved", variant: "success" });
        }}
      >
        Save notes
      </button>
    </Stack>
  );
}
```

# Skeleton

A pulsing placeholder shape that holds the layout while content loads.

## When to use

Content whose shape is known and that loads for more than a moment: cards, rows, text blocks. A whole-page or unknown wait: a spinner or Button `isLoading`. Nothing to show after load: [EmptyState](EmptyState.md). See [feedback](../patterns/feedback.md).

## Content

None. A Skeleton has no text; size it to the content it stands for (`variant`, `width`, `height`, `lines`).

## States

Shapes `rect` (default), `text`, `heading`, `circle`, `card`. `lines` greater than 1 with `text` or `heading` shortens the last line. It is itself the loading state; error and empty are the caller's.

## Accessibility

- A single Skeleton is `aria-hidden`: it is silent to screen readers on its own.
- `SkeletonGroup` is the accessible form: `role="status"`, `aria-busy="true"` and a localized label, so loading is announced once for the whole group.
- Reduced motion: under `prefers-reduced-motion: reduce` the shimmer animation is off and the shape stays at half opacity (`Skeleton.module.css`).

## Consistency

Compose a group that mirrors the loaded layout and swap it for the content in place so nothing shifts. Hospitality has 47 files using Skeleton but only 11 using `SkeletonGroup`.

## Do and don't

| Do                                                                                                             | Don't                                              |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `<SkeletonGroup><Skeleton variant="circle" width={40} /><Skeleton variant="text" lines={2} /></SkeletonGroup>` | Bare Skeletons with no group, so loading is silent |

## Gaps

- A bare Skeleton still gives assistive tech no loading cue. A dev-only `console.warn` fires when one is not inside a `SkeletonGroup`; production behaviour is unchanged and most hospitality uses are still bare.

Decision: [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) sets how loading, success and failure show.

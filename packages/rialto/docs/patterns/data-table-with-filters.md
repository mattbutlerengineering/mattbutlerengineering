# Data table with filters

Find, sort and act on many rows without losing the place.

## When to use

More than about 15 rows, or rows the user must compare, sort or act on. For today's reservations as a service list use `ReservationList`; for a few static rows use `Table`.

## Components

`DataTable`, `Input` (search), `Select` or `SegmentedControl` (filters), `Pagination`, `Skeleton`, `EmptyState`, `Button` (bulk actions). Choice of filter control: [decision tree](../decision-tree/index.md).

## Anatomy

1. Toolbar above the table: search first, then filters, then bulk actions on the far side.
2. Table with a labelled region, sortable headers and one row header column.
3. Footer: result count and `Pagination`.

## States

- **Loading**: `Skeleton` rows in the table's shape; the toolbar stays usable.
- **Empty, no data yet**: `EmptyState` that says what belongs here and offers the add action.
- **Zero results**: `EmptyState` that names the filters and offers `Clear filters`; this differs from first-run empty.
- **Error**: an `Alert` with the template from [message templates](../content/message-templates.md), keeping the last good rows when there are any.
- **Selected**: the bulk action bar shows the count (`3 selected`).
- **Long data**: 150 rows and a 60-character name scroll or truncate with `data-truncate`; nothing clips.

## Accessibility

- The table has a `label`; sort state is conveyed by `aria-sort`, not only an arrow.
- Filter changes announce the new result count politely (`12 results`).
- Every control reaches 44px on touch widths ([ui-quality](../../../../.claude/rules/ui-quality.md)).

## Do and don't

| Do                                              | Don't                                |
| ----------------------------------------------- | ------------------------------------ |
| Keep filters in the URL so a view can be shared | Hold filters only in component state |
| Show the count of results and of selected rows  | Hide how many rows a filter removed  |
| Reset to page 1 when a filter changes           | Leave the user on an empty page 6    |
| Name columns with nouns                         | Abbreviate headers to fit            |

## Worked example

```tsx
import { DataTable, EmptyState, Input, Skeleton, Stack } from "@mattbutlerengineering/rialto";
import { useState } from "react";

interface Row {
  id: string;
  guest: string;
  party: number;
  time: string;
}

const columns = [
  { key: "guest", header: "Guest", rowHeader: true },
  { key: "party", header: "Party" },
  { key: "time", header: "Time" },
];

export function ReservationsTable({ rows, loading }: { rows: Row[]; loading: boolean }) {
  const [query, setQuery] = useState("");
  const shown = rows.filter((row) => row.guest.toLowerCase().includes(query.toLowerCase()));

  if (loading) return <Skeleton />;

  return (
    <Stack gap="md">
      <Input
        label="Search guests"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {shown.length === 0 ? (
        <EmptyState heading="No reservations match" description="Try a different name." />
      ) : (
        <DataTable
          label="Reservations"
          columns={columns}
          data={shown}
          rowKey={(row) => (row as Row).id}
        />
      )}
    </Stack>
  );
}
```

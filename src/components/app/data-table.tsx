import type { ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/app/empty-state";

export interface DataColumn<T> {
  key: string;
  header: ReactNode;
  className?: string;
  cell: (row: T) => ReactNode;
}

export function DataTable<T>({
  columns,
  data,
  onRowClick,
  isRowSelected,
  emptyTitle,
  emptyDescription,
}: {
  columns: DataColumn<T>[];
  data: T[];
  onRowClick?: (row: T) => void;
  isRowSelected?: (row: T) => boolean;
  emptyTitle: string;
  emptyDescription: string;
}) {
  if (!data.length) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="overflow-x-auto [&_td.text-right]:whitespace-nowrap [&_td:first-child]:whitespace-nowrap rounded-[20px] bg-card px-3 py-2 shadow-card group-data-[slot=card]/card:rounded-none group-data-[slot=card]/card:p-0 group-data-[slot=card]/card:shadow-none">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead key={column.key} className={column.className}>
                {column.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((row, index) => (
            <TableRow
              key={index}
              onClick={() => onRowClick?.(row)}
              data-state={isRowSelected?.(row) ? "selected" : undefined}
              className={
                onRowClick
                  ? "cursor-pointer transition-colors hover:bg-muted/60"
                  : "transition-colors hover:bg-muted/40"
              }
            >
              {columns.map((column) => (
                <TableCell key={column.key} className={column.className}>
                  {column.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

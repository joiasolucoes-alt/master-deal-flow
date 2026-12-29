import { Progress } from "@/components/ui/progress";

/** Ranking em barras: nome, valor e a proporção em relação ao maior item. */
export function BarList({
  items,
  format,
  empty,
}: {
  items: Array<{ name: string; value: number }>;
  format: (value: number) => string;
  empty: string;
}) {
  const max = Math.max(...items.map((item) => item.value), 0);
  if (!max) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-4">
      {items.map((item) => (
        <li key={item.name} className="space-y-2">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0">{item.name}</span>
            <span className="shrink-0 font-semibold tabular-nums">{format(item.value)}</span>
          </div>
          <Progress value={(item.value / max) * 100} className="h-1.5" aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}

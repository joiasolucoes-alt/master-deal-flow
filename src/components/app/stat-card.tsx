import { useId, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Sparkline inline em SVG (sem dependência de biblioteca de gráfico).
 * A cor codifica a direção da tendência: verde (alta) ou vermelho (queda),
 * usando os tokens semânticos — mesma linguagem de cor dos badges e gráficos.
 */
function Sparkline({ data, positive }: { data: number[]; positive: boolean }) {
  const gradientId = useId();
  if (data.length < 2) return null;

  const width = 120;
  const height = 32;
  const pad = 2;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  const points = data.map((value, index) => {
    const x = pad + (index / (data.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (value - min) / range) * (height - pad * 2);
    return [x, y] as const;
  });

  const line = points
    .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${points[points.length - 1][0].toFixed(1)},${height} L${points[0][0].toFixed(1)},${height} Z`;
  const stroke = positive ? "var(--color-success)" : "var(--color-danger)";

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="mt-1 h-8 w-full"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity={0.2} />
          <stop offset="100%" stopColor={stroke} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** Reúne os indicadores da página num cartão só, em vez de uma caixa para cada. */
export function StatGroup({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Card
      className={cn(
        "grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-5 gap-y-6 px-5 py-5 sm:px-6",
        className,
      )}
    >
      {children}
    </Card>
  );
}

const toneIcon = {
  success: "text-muted-foreground",
  warning: "text-warning",
  danger: "text-danger",
  info: "text-muted-foreground",
} as const;

export function StatCard({
  label,
  value,
  delta,
  icon: Icon,
  tone = "success",
  trend,
  trendPositive,
}: {
  label: string;
  value: string;
  delta?: string;
  icon: LucideIcon;
  tone?: keyof typeof toneIcon;
  /** Série numérica opcional para renderizar um sparkline sob o valor. */
  trend?: number[];
  /** Direção da série (controla a cor do sparkline). Default: infere do delta. */
  trendPositive?: boolean;
}) {
  const positive = !delta?.trim().startsWith("-");
  // Zero vencido não é problema: o vermelho fica só para quando há valor.
  const hasValue = /[1-9]/.test(value);
  const alert = tone === "danger" && hasValue;

  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        <Icon
          className={cn("h-4 w-4 shrink-0", hasValue ? toneIcon[tone] : "text-muted-foreground")}
          aria-hidden="true"
        />
        {label}
      </p>
      <p
        data-metric
        className={cn(
          "mt-1 text-xl font-bold leading-7 sm:text-2xl tracking-[-0.022em]",
          alert ? "text-danger" : "text-foreground",
        )}
      >
        {value}
      </p>
      {delta ? (
        <p
          className={cn(
            "mt-1 inline-flex items-center gap-1 text-[13px] font-medium",
            positive ? "text-success" : "text-danger",
          )}
        >
          {positive ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
          {delta}
        </p>
      ) : null}
      {trend && trend.length > 1 ? (
        <Sparkline data={trend} positive={trendPositive ?? positive} />
      ) : null}
    </div>
  );
}

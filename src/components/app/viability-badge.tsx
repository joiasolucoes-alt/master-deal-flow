import { AlertTriangle, CheckCircle2, CircleDashed, OctagonAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Viability } from "@/data/types";

const viabilityStyles: Record<Viability, { className: string; icon: typeof CheckCircle2 }> = {
  Viável: { className: "bg-success-soft text-success", icon: CheckCircle2 },
  Atenção: { className: "bg-warning-soft text-warning", icon: AlertTriangle },
  Inviável: { className: "bg-danger-soft text-danger", icon: OctagonAlert },
  Pendente: { className: "bg-muted text-muted-foreground", icon: CircleDashed },
};

export function ViabilityBadge({
  viability,
  compact = false,
}: {
  viability: Viability;
  compact?: boolean;
}) {
  const config = viabilityStyles[viability];
  const Icon = config.icon;
  return (
    <div
      className={cn(
        "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold",
        config.className,
        compact && "px-2.5 py-1 text-xs",
      )}
    >
      <Icon className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
      <span>{viability}</span>
    </div>
  );
}

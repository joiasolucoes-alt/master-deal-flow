import { cn } from "@/lib/utils";

export function ProgressStepper({
  steps,
  activeStep,
  onStepChange,
}: {
  steps: string[];
  activeStep: number;
  onStepChange?: (index: number) => void;
}) {
  return (
    <ol className="flex max-w-full gap-2 overflow-x-auto pb-1 xl:overflow-visible">
      {steps.map((step, index) => {
        const active = index === activeStep;
        return (
          <li key={step} className="min-w-[104px] flex-1">
            <button
              type="button"
              aria-current={active ? "step" : undefined}
              onClick={() => onStepChange?.(index)}
              className={cn(
                "group/step w-full rounded-lg pb-1 pt-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "font-semibold text-foreground"
                  : "font-medium text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "mb-2 block h-1 rounded-full transition-colors",
                  index <= activeStep ? "bg-chart-1" : "bg-sidebar-accent",
                )}
              />
              {step}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

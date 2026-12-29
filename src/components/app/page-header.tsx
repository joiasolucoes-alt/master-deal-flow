import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "grid gap-4 lg:grid-cols-[minmax(16rem,1fr)_minmax(0,auto)] lg:items-end",
        className,
      )}
    >
      <div className="min-w-0 space-y-1">
        <h1 className="text-[28px] font-bold leading-tight tracking-[-0.024em] text-foreground md:text-[32px]">
          {title}
        </h1>
        {description ? (
          <p className="max-w-3xl text-[15px] leading-[21px] text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {action ? (
        <div className="page-actions flex flex-wrap items-center gap-2.5">{action}</div>
      ) : null}
    </header>
  );
}

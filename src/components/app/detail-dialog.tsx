import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** Janela centralizada para conferir um registro: título fixo, conteúdo rolando. */
export function DetailDialog({
  open,
  onOpenChange,
  title,
  description,
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn("flex max-h-[88dvh] max-w-3xl flex-col gap-0 overflow-hidden p-0", className)}
      >
        <DialogHeader className="shrink-0 border-b border-border px-5 py-5 pr-14 text-left sm:px-7">
          <DialogTitle className="text-xl leading-7">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-7">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}

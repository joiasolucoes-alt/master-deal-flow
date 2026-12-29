import { useState } from "react";
import { Input } from "@/components/ui/input";

/**
 * Aceita "7 14 21", "7,14,21" ou "7/14/21". O texto só é normalizado ao sair do
 * campo: reescrever a cada tecla apagava a vírgula antes do próximo número.
 */
export function InstallmentDaysInput({
  days,
  onDaysChange,
}: {
  days: number[];
  onDaysChange: (days: number[]) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <Input
        value={typed ?? days.join(" / ")}
        placeholder="7 / 14 / 21"
        onChange={(event) => {
          const text = event.target.value.replace(/[^\d\s,/;-]/g, "");
          setTyped(text);
          onDaysChange((text.match(/\d{1,3}/g) ?? []).map(Number));
        }}
        onBlur={() => setTyped(null)}
      />
      <p className="text-xs font-normal text-muted-foreground">
        {days.length > 1
          ? `${days.length} parcelas iguais`
          : days.length === 1
            ? "Parcela única"
            : "Informe ao menos um prazo"}
      </p>
    </div>
  );
}

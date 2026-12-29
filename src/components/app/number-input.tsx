import { useLayoutEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatPtNumber, maskTypedNumber, parsePtNumber } from "@/lib/masks";

export interface NumberInputProps extends Omit<
  React.ComponentProps<typeof Input>,
  "value" | "onChange" | "type" | "prefix"
> {
  value: number;
  onValueChange: (value: number) => void;
  /** Casas decimais sempre exibidas ao sair do campo. */
  minDigits?: number;
  /** Máximo de casas aceitas na digitação. */
  maxDigits?: number;
  allowNegative?: boolean;
  prefix?: string;
  suffix?: string;
}

/**
 * Campo numérico com máscara brasileira.
 *
 * Substitui `<input type="number">`, que deixava um "0" preso na frente do que
 * era digitado e não mostrava separador de milhar. Aqui o zero vira placeholder,
 * o conteúdo é selecionado ao entrar no campo e o ponto de milhar aparece
 * durante a digitação, sem tirar o cursor do lugar.
 */
export function NumberInput({
  value,
  onValueChange,
  minDigits = 0,
  maxDigits = minDigits,
  allowNegative = false,
  prefix,
  suffix,
  className,
  placeholder,
  onFocus,
  onBlur,
  ...props
}: NumberInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const caretFromEndRef = useRef<number | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const formatted =
    !Number.isFinite(value) || value === 0 ? "" : formatPtNumber(value, minDigits, maxDigits);
  const text = typed ?? formatted;

  // Reposiciona o cursor pela distância até o fim: os pontos de milhar entram
  // sempre à esquerda, então essa distância não muda.
  useLayoutEffect(() => {
    if (caretFromEndRef.current === null || !inputRef.current) return;
    const position = Math.max(0, inputRef.current.value.length - caretFromEndRef.current);
    inputRef.current.setSelectionRange(position, position);
    caretFromEndRef.current = null;
  }, [text]);

  function commit(next: string) {
    setTyped(next);
    onValueChange(parsePtNumber(next.replace(/\./g, "")));
  }

  return (
    <div className={cn("relative", className)}>
      {prefix ? (
        <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-xs text-muted-foreground">
          {prefix}
        </span>
      ) : null}
      <Input
        {...props}
        ref={inputRef}
        type="text"
        inputMode={maxDigits > 0 ? "decimal" : "numeric"}
        autoComplete="off"
        className={cn("text-right tabular-nums", prefix && "pl-8", suffix && "pr-7")}
        placeholder={placeholder ?? formatPtNumber(0, minDigits)}
        value={text}
        onFocus={(event) => {
          setTyped(formatted);
          event.currentTarget.select();
          onFocus?.(event);
        }}
        // Ao soltar o mouse o navegador desfaria a seleção e o número digitado se
        // juntaria ao antigo. No primeiro clique só focamos; o segundo põe o cursor.
        onMouseDown={(event) => {
          if (document.activeElement === event.currentTarget || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus();
        }}
        onChange={(event) => {
          const { value: raw, selectionStart } = event.currentTarget;
          caretFromEndRef.current = raw.length - (selectionStart ?? raw.length);
          commit(maskTypedNumber(raw, maxDigits, allowNegative));
        }}
        onPaste={(event) => {
          const parsed = parsePtNumber(event.clipboardData.getData("text"));
          event.preventDefault();
          const safe = allowNegative ? parsed : Math.abs(parsed);
          commit(formatPtNumber(safe, 0, maxDigits));
        }}
        onBlur={(event) => {
          setTyped(null);
          onBlur?.(event);
        }}
      />
      {suffix ? (
        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted-foreground">
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

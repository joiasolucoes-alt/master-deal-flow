import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { lookupCep, type CepAddress } from "@/lib/cep";
import { maskCep, onlyDigits } from "@/lib/masks";

interface CepInputProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  onAddressFound: (address: CepAddress) => void;
}

/** CEP com máscara: ao completar 8 dígitos, busca o endereço e avisa a tela. */
export function CepInput({ id, value, onValueChange, onAddressFound }: CepInputProps) {
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);

  async function search(cep: string) {
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    try {
      const address = await lookupCep(cep, controller.signal);
      if (controller.signal.aborted) return;
      if (!address) {
        setMessage({ text: "CEP não encontrado. Confira ou preencha a cidade.", error: true });
        return;
      }
      setMessage({
        text: [address.street, address.district, `${address.city}/${address.state}`]
          .filter(Boolean)
          .join(", "),
      });
      onAddressFound(address);
    } catch {
      if (controller.signal.aborted) return;
      setMessage({ text: "Consulta de CEP fora do ar. Preencha a cidade à mão.", error: true });
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function handleChange(raw: string) {
    const next = maskCep(raw);
    if (next === value) return;
    onValueChange(next);
    requestRef.current?.abort();
    setLoading(false);
    setMessage(null);
    if (onlyDigits(next).length === 8) void search(next);
  }

  return (
    <div className="space-y-1">
      <div className="relative">
        <Input
          id={id}
          value={value}
          inputMode="numeric"
          autoComplete="postal-code"
          placeholder="00000-000"
          onChange={(event) => handleChange(event.target.value)}
        />
        {loading ? (
          <Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />
        ) : null}
      </div>
      {message ? (
        <p
          role="status"
          className={message.error ? "text-xs text-danger" : "text-xs text-muted-foreground"}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}

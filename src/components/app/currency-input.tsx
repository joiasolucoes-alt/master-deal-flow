import { NumberInput, type NumberInputProps } from "@/components/app/number-input";

/** Valor em R$ com milhar e centavos. Use `maxDigits={4}` para preço unitário. */
export function CurrencyInput(props: NumberInputProps) {
  return <NumberInput prefix="R$" minDigits={2} maxDigits={2} {...props} />;
}

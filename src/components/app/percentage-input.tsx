import { NumberInput, type NumberInputProps } from "@/components/app/number-input";

export function PercentageInput(props: NumberInputProps) {
  return <NumberInput suffix="%" minDigits={2} maxDigits={2} {...props} />;
}

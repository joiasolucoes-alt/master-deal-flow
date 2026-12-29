/** Máscaras e leitura de números no padrão brasileiro (1.234,56). */

export function onlyDigits(value: string) {
  return value.replace(/\D/g, "");
}

export function maskCpf(value: string) {
  return onlyDigits(value)
    .slice(0, 11)
    .replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1-$2");
}

export function maskCnpj(value: string) {
  return onlyDigits(value)
    .slice(0, 14)
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

export function maskCpfOrCnpj(value: string) {
  return onlyDigits(value).length > 11 ? maskCnpj(value) : maskCpf(value);
}

export function maskPhone(value: string) {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length <= 2) return digits;
  const split = digits.length > 10 ? 7 : 6;
  const head = `(${digits.slice(0, 2)}) ${digits.slice(2, split)}`;
  return digits.length > split ? `${head}-${digits.slice(split)}` : head;
}

export function maskCep(value: string) {
  return onlyDigits(value)
    .slice(0, 8)
    .replace(/^(\d{5})(\d)/, "$1-$2");
}

/** Placa antiga (ABC1234) ou Mercosul (ABC1D23), sempre em maiúsculas. */
export function maskPlate(value: string) {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 7);
}

function hasValidCheckDigits(digits: string, weights: number[][]) {
  if (/^(\d)\1+$/.test(digits)) return false;
  return weights.every((row) => {
    const sum = row.reduce((total, weight, index) => total + weight * Number(digits[index]), 0);
    const rest = sum % 11;
    return Number(digits[row.length]) === (rest < 2 ? 0 : 11 - rest);
  });
}

export function isValidCpf(value: string) {
  const digits = onlyDigits(value);
  return (
    digits.length === 11 &&
    hasValidCheckDigits(digits, [
      [10, 9, 8, 7, 6, 5, 4, 3, 2],
      [11, 10, 9, 8, 7, 6, 5, 4, 3, 2],
    ])
  );
}

export function isValidCnpj(value: string) {
  const digits = onlyDigits(value);
  return (
    digits.length === 14 &&
    hasValidCheckDigits(digits, [
      [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
      [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2],
    ])
  );
}

export function isValidPlate(value: string) {
  return /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(maskPlate(value));
}

/**
 * Lê número digitado ou colado. Aceita "1.234,56", "R$ 1.234,56" e também
 * "1234.56" (formato que vem de planilhas em inglês).
 */
export function parsePtNumber(value: string) {
  const clean = value.replace(/[^\d.,-]/g, "");
  if (!/\d/.test(clean)) return 0;
  const negative = clean.startsWith("-");
  const body = clean.replace(/-/g, "");
  const isDotDecimal =
    !body.includes(",") && /^\d+\.\d+$/.test(body) && !/^\d{1,3}\.\d{3}$/.test(body);
  const normalized = isDotDecimal ? body : body.replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return 0;
  return negative ? -parsed : parsed;
}

export function formatPtNumber(value: number, minDigits: number, maxDigits = minDigits) {
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  }).format(value);
}

/** Aplica o separador de milhar enquanto a pessoa digita, sem mexer nos decimais. */
export function maskTypedNumber(raw: string, maxDigits: number, allowNegative = false) {
  // Teclado numérico manda "." como separador decimal.
  const text = raw.endsWith(".") ? `${raw.slice(0, -1)},` : raw;
  const negative = allowNegative && text.trim().startsWith("-");
  const clean = text.replace(/[^\d,]/g, "");
  const commaIndex = clean.indexOf(",");
  const integerRaw = commaIndex >= 0 ? clean.slice(0, commaIndex) : clean;
  const decimals = commaIndex >= 0 ? clean.slice(commaIndex + 1).replace(/,/g, "") : "";
  const integer = integerRaw.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const hasDecimals = maxDigits > 0 && commaIndex >= 0;
  return `${negative ? "-" : ""}${integer || (hasDecimals ? "0" : "")}${
    hasDecimals ? `,${decimals.slice(0, maxDigits)}` : ""
  }`;
}

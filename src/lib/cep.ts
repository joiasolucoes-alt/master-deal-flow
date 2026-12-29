import { onlyDigits } from "@/lib/masks";

export interface CepAddress {
  cep: string;
  street: string;
  district: string;
  city: string;
  state: string;
}

async function fetchJson(url: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(6_000);
  const response = await fetch(url, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Consulta de CEP respondeu ${response.status}.`);
  return (await response.json()) as Record<string, unknown>;
}

/**
 * Consulta o CEP no ViaCEP e, se o serviço estiver fora, na BrasilAPI.
 * Retorna `null` quando o CEP não existe; lança erro quando ninguém respondeu.
 */
export async function lookupCep(value: string, signal?: AbortSignal): Promise<CepAddress | null> {
  const cep = onlyDigits(value);
  if (cep.length !== 8) return null;

  try {
    const data = await fetchJson(`https://viacep.com.br/ws/${cep}/json/`, signal);
    if (!data || data.erro) return null;
    return {
      cep,
      street: String(data.logradouro ?? ""),
      district: String(data.bairro ?? ""),
      city: String(data.localidade ?? ""),
      state: String(data.uf ?? ""),
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    const data = await fetchJson(`https://brasilapi.com.br/api/cep/v1/${cep}`, signal);
    if (!data) return null;
    return {
      cep,
      street: String(data.street ?? ""),
      district: String(data.neighborhood ?? ""),
      city: String(data.city ?? ""),
      state: String(data.state ?? ""),
    };
  }
}

type Fetch = typeof fetch;

export interface SessionTokens {
  /** Token da sessão guardada, sem falar com o servidor quando ainda parece válido. */
  current: () => Promise<string | null>;
  /** Pede um token novo ao servidor. */
  renew: () => Promise<string | null>;
}

const EXPIRED_MESSAGE = /jwt expired|PGRST303|token is expired|"?exp\\?"? claim/i;

/** O banco responde 401 e o Storage, 400; só o texto diz que o motivo é o vencimento. */
async function isExpiredSessionResponse(response: Response) {
  if (![400, 401, 403].includes(response.status)) return false;
  try {
    return EXPIRED_MESSAGE.test(await response.clone().text());
  } catch {
    return false;
  }
}

/**
 * O Supabase renova o login pelo relógio do computador. Com a hora atrasada ele segue
 * usando um token que o servidor já recusa. Aqui quem decide é o servidor: se ele
 * responder que o login venceu, renova e repete a chamada uma única vez. É seguro
 * repetir gravações porque a recusada nem chegou a ser executada.
 */
export function createSessionFetch(tokens: SessionTokens, baseFetch: Fetch = fetch): Fetch {
  let renewing: Promise<string | null> | null = null;

  // Várias chamadas vencem juntas; uma única renovação atende todas.
  const getFreshToken = (rejected: string) => {
    renewing ??= (async () => {
      const current = await tokens.current();
      return current && current !== rejected ? current : tokens.renew();
    })().finally(() => {
      renewing = null;
    });
    return renewing;
  };

  return async (input, init) => {
    const response = await baseFetch(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    // A própria renovação passa por /auth/v1: interceptá-la travaria esperando a si mesma.
    if (response.ok || url.includes("/auth/v1/")) return response;

    const headers = new Headers(init?.headers);
    const rejected = headers.get("Authorization")?.replace(/^Bearer /i, "");
    if (!rejected || !(await isExpiredSessionResponse(response))) return response;

    try {
      const token = await getFreshToken(rejected);
      if (!token || token === rejected) return response;
      headers.set("Authorization", `Bearer ${token}`);
    } catch (error) {
      console.warn("Não foi possível renovar o login vencido.", error);
      return response;
    }
    return baseFetch(input, { ...init, headers });
  };
}

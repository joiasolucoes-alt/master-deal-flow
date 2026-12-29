import { useCallback, useEffect, useState } from "react";
import type { FreightDriverEmploymentType } from "@/data/types";
import { useAppContext } from "@/features/app/app-context";
import { isSupabaseProvider } from "@/lib/dataProvider";
import { readLocalStorage, writeLocalStorage } from "@/lib/local-storage";
import { isValidCnpj, isValidCpf, isValidPlate, onlyDigits } from "@/lib/masks";
import { ensureSupabaseSession, getSupabaseClient } from "@/lib/supabaseClient";

export type RegistryKind = "carrier" | "driver" | "vehicle";

/** Cadastro reutilizável do Frete. `name` é a descrição quando o tipo é veículo. */
export interface RegistryEntry {
  id: string;
  kind: RegistryKind;
  name: string;
  document?: string;
  phone?: string;
  employmentType?: FreightDriverEmploymentType;
  plate?: string;
  trailerPlate?: string;
  antt?: string;
  active: boolean;
}

export const REGISTRY_LABEL: Record<RegistryKind, { one: string; many: string }> = {
  carrier: { one: "Transportadora", many: "Transportadoras" },
  driver: { one: "Motorista", many: "Motoristas" },
  vehicle: { one: "Veículo", many: "Veículos" },
};

const TABLE = "freight_registry";
const STORAGE_KEY = "master-flow-freight-registry";

export function createRegistryEntry(kind: RegistryKind): RegistryEntry {
  return { id: crypto.randomUUID(), kind, name: "", active: true };
}

/** O que identifica um cadastro: documento ou placa e, sem eles, o nome. */
function identity(entry: RegistryEntry) {
  const key = entry.kind === "vehicle" ? entry.plate : onlyDigits(entry.document ?? "");
  return key || entry.name.trim().toLowerCase();
}

export function validateRegistryEntry(entry: RegistryEntry, entries: RegistryEntry[]) {
  if (entry.name.trim().length < 2) {
    return entry.kind === "vehicle" ? "Informe a descrição do veículo." : "Informe o nome.";
  }
  const digits = onlyDigits(entry.document ?? "");
  if (entry.kind === "driver" && !isValidCpf(digits)) return "Informe um CPF válido.";
  if (entry.kind === "carrier" && digits && !isValidCpf(digits) && !isValidCnpj(digits)) {
    return "O CNPJ/CPF informado não é válido.";
  }
  const phoneDigits = onlyDigits(entry.phone ?? "").length;
  if (phoneDigits > 0 && phoneDigits < 10) return "Informe o telefone com DDD.";
  if (entry.kind === "vehicle" && !isValidPlate(entry.plate ?? "")) {
    return "Informe uma placa válida, como ABC1D23.";
  }
  if (entry.trailerPlate && !isValidPlate(entry.trailerPlate)) {
    return "A placa da carreta não é válida.";
  }
  const duplicate = entries.find(
    (item) =>
      item.id !== entry.id && item.kind === entry.kind && identity(item) === identity(entry),
  );
  return duplicate ? `Já existe um cadastro igual: ${duplicate.name}.` : null;
}

type RegistryRow = { id: string; kind: RegistryKind; name: string; active: boolean; data: unknown };

function rowToEntry(row: RegistryRow): RegistryEntry {
  const data = (row.data ?? {}) as Partial<RegistryEntry>;
  return { ...data, id: row.id, kind: row.kind, name: row.name, active: row.active };
}

function isMissingTable(error: { code?: string }) {
  return error.code === "42P01" || error.code === "PGRST205";
}

async function loadRemote(): Promise<RegistryEntry[] | null> {
  await ensureSupabaseSession();
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.from(TABLE).select("id,kind,name,active,data").order("name");
  if (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
  return ((data ?? []) as RegistryRow[]).map(rowToEntry);
}

/**
 * Enquanto a tabela não existir no Supabase (manual-sql/039), o cadastro fica neste
 * navegador e `shared` é false, para a tela avisar.
 */
export function useFreightRegistry() {
  const { auth } = useAppContext();
  const organizationId = auth.currentOrganization?.id;
  const [entries, setEntries] = useState<RegistryEntry[]>(() => readLocalStorage(STORAGE_KEY, []));
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseProvider()) return;
    let cancelled = false;
    loadRemote()
      .then((remote) => {
        if (cancelled || !remote) return;
        setEntries(remote);
        setShared(true);
      })
      .catch((cause) => {
        console.warn("Não foi possível carregar os cadastros do frete.", cause);
        if (!cancelled) setError("Não foi possível carregar os cadastros. Atualize a página.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = useCallback(
    async (entry: RegistryEntry) => {
      if (shared) {
        const client = getSupabaseClient();
        if (!client) throw new Error("Supabase não está configurado.");
        const { id, kind, name, active, ...data } = entry;
        const { error: saveError } = await client
          .from(TABLE)
          .upsert({ id, kind, name, active, data, organization_id: organizationId });
        if (saveError) throw new Error("Não foi possível salvar o cadastro.");
      }
      setEntries((current) => {
        const next = [...current.filter((item) => item.id !== entry.id), entry].sort((a, b) =>
          a.name.localeCompare(b.name, "pt-BR"),
        );
        if (!shared) writeLocalStorage(STORAGE_KEY, next);
        return next;
      });
    },
    [organizationId, shared],
  );

  const remove = useCallback(
    async (id: string) => {
      if (shared) {
        const { error: removeError } = await getSupabaseClient()!.from(TABLE).delete().eq("id", id);
        if (removeError) throw new Error("Não foi possível excluir o cadastro.");
      }
      setEntries((current) => {
        const next = current.filter((item) => item.id !== id);
        if (!shared) writeLocalStorage(STORAGE_KEY, next);
        return next;
      });
    },
    [shared],
  );

  return { entries, save, remove, error, localOnly: isSupabaseProvider() && !shared };
}

import type { SupabaseClient } from "@supabase/supabase-js";

const queues = new Map<string, Promise<unknown>>();
let pending = 0;
let version = 0;

/**
 * Grava em fila por registro. Cada gravação leva o estado completo, então as que
 * ficaram para trás na fila são puladas e só a mais recente vai para o banco.
 */
export function queueRemoteWrite<T>(key: string, write: () => Promise<T>): Promise<T | undefined> {
  version += 1;
  pending += 1;
  const previous = queues.get(key) ?? Promise.resolve();
  const run: Promise<T | undefined> = previous
    .catch(() => undefined)
    .then(() => (queues.get(key) === run ? write() : undefined));
  queues.set(key, run);

  const finish = () => {
    version += 1;
    pending -= 1;
    if (queues.get(key) === run) queues.delete(key);
  };
  run.then(finish, finish);
  return run;
}

/** Guarde antes de ler do banco e confira depois com `isRemoteReadStale`. */
export function markRemoteRead() {
  return version;
}

/** Houve gravação durante a leitura: o que foi lido pode ser anterior a ela. */
export function isRemoteReadStale(mark: number) {
  return pending > 0 || version !== mark;
}

/**
 * Troca as linhas filhas gravando as novas antes de apagar as que sobraram, para
 * ninguém ler o registro sem itens no meio da gravação.
 */
export async function replaceChildRows(
  client: SupabaseClient,
  table: string,
  parent: { column: string; id: string },
  rows: Record<string, unknown>[],
  conflictColumn = "external_id",
) {
  let keepIds: string[] = [];
  if (rows.length > 0) {
    const { data, error } = await client
      .from(table)
      .upsert(rows, { onConflict: `${parent.column},${conflictColumn}` })
      .select("id");
    if (error) throw error;
    keepIds = (data ?? []).map((row) => row.id as string);
    // Sem os ids não dá para saber o que sobrou; apagar levaria as linhas novas junto.
    if (keepIds.length !== rows.length) {
      throw new Error(`Gravação incompleta em ${table}.`);
    }
  }

  const leftovers = client.from(table).delete().eq(parent.column, parent.id);
  const { error } = await (keepIds.length
    ? leftovers.not("id", "in", `(${keepIds.join(",")})`)
    : leftovers);
  if (error) throw error;
}

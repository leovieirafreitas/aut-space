import "server-only";

/*
  Memória das telas. Cada ida ao banco custa uns 0,25 s, e as telas mostram quase sempre o que já mostraram há pouco.
  O resultado de cada consulta fica guardado no servidor até alguma tabela que ela lê mudar.

  Quem avisa que mudou é o cliente do banco (db.ts): toda gravação passa por ele, seja do painel, do motor ou do Claude.
  Assim a tela nunca mostra um dado velho por esquecimento de quem gravou.
*/

/** O que for alterado direto no Supabase, sem passar pelo servidor, aparece no máximo depois disso. */
const MAX_AGE_MS = 5 * 60_000;
const MAX_ENTRIES = 300;

type Entry = { at: number; stamp: string; value: Promise<unknown> };
type Memory = { changes: Map<string, number>; entries: Map<string, Entry> };

// As telas e as rotas (avisos da Meta, cron, Claude) carregam cópias separadas deste arquivo: a memória é uma só.
const shared = globalThis as typeof globalThis & { autSpaceMemory?: Memory };
const memory = (shared.autSpaceMemory ??= { changes: new Map(), entries: new Map() });

/** Uma tabela mudou: o que foi lido dela antes não vale mais. */
export function tableChanged(table: string) {
  memory.changes.set(table, (memory.changes.get(table) ?? 0) + 1);
}

/**
 * Devolve o resultado guardado, ou busca e guarda. A chave precisa dizer de quem são os dados (dono ou contas).
 * O carimbo é tirado antes de buscar: se algo mudar durante a busca, a próxima tela busca de novo.
 */
export function remember<T>(key: string, tables: string[], load: () => Promise<T>): Promise<T> {
  const stamp = tables.map((table) => memory.changes.get(table) ?? 0).join(".");
  const now = Date.now();
  const known = memory.entries.get(key);
  if (known && known.stamp === stamp && now - known.at < MAX_AGE_MS) return known.value as Promise<T>;

  const entry: Entry = { at: now, stamp, value: load() };
  memory.entries.delete(key);
  memory.entries.set(key, entry);
  // Falha não fica guardada.
  entry.value.catch(() => {
    if (memory.entries.get(key) === entry) memory.entries.delete(key);
  });
  if (memory.entries.size > MAX_ENTRIES) memory.entries.delete(memory.entries.keys().next().value!);
  return entry.value as Promise<T>;
}

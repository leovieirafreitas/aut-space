import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
import { db } from "./db";
import { getSession, type Owner } from "./session";

/*
  Separação dos dados por dono. Cada conta do Instagram tem um dono (accounts.owner),
  e tudo o mais (fluxos, contatos, agenda, métricas) pende de uma conta.
  O painel só lê e altera o que é das contas do dono de quem entrou.

  Quem chama sem sessão de navegador (o servidor MCP, autenticado pela chave) declara o dono com runAsOwner.
  O motor e os crons não usam estas funções: eles trabalham com todas as contas.
*/

const forcedOwner = new AsyncLocalStorage<Owner>();

/** Roda fn como se a sessão fosse deste dono. Usado pelo servidor MCP, cujas chaves são do login principal. */
export function runAsOwner<T>(owner: Owner, fn: () => T): T {
  return forcedOwner.run(owner, fn);
}

/** Dono de quem está usando agora, ou null sem sessão (crons e rotinas internas). */
export const ownerOrNull = cache(async (): Promise<Owner | null> => {
  const forced = forcedOwner.getStore();
  if (forced) return forced;
  return (await getSession())?.owner ?? null;
});

/** Dono de quem está usando agora. Sem sessão, para: nada do painel pode ler dados sem saber de quem são. */
export async function currentOwner(): Promise<Owner> {
  const owner = await ownerOrNull();
  if (!owner) throw new Error("Sem sessão: não dá para saber de quem são os dados.");
  return owner;
}

/** Nenhuma conta tem este id: serve de filtro quando o dono ainda não conectou conta nenhuma. */
const NO_ACCOUNT = "00000000-0000-0000-0000-000000000000";

/** IDs das contas do dono atual. Nunca vem vazia, para o filtro .in() não liberar nem quebrar a consulta. */
export const ownedAccountIds = cache(async (): Promise<string[]> => {
  const owner = await currentOwner();
  const { data, error } = await db().from("accounts").select("id").eq("owner", owner).returns<{ id: string }[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  const ids = (data ?? []).map((row) => row.id);
  return ids.length > 0 ? ids : [NO_ACCOUNT];
});

/** true se a conta é do dono atual. */
export async function ownsAccount(accountId: string): Promise<boolean> {
  return (await ownedAccountIds()).includes(accountId);
}

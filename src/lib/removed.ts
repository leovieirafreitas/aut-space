import "server-only";

/*
  Contas removidas do painel desde que o servidor ligou. O banco já faz as próximas rodadas pularem a conta; isto para o
  que estava em andamento com o token na memória: comentários esperando a vez, conferência de "Já segui".
  Fica em globalThis pelo mesmo motivo das filas (lanes.ts): quem remove é uma ação da tela, quem atende é uma rota.
*/
const store = globalThis as typeof globalThis & { __autSpaceRemoved?: Set<string> };
const removed = (store.__autSpaceRemoved ??= new Set<string>());

export const markRemoved = (accountId: string) => void removed.add(accountId);
export const markBack = (accountId: string) => void removed.delete(accountId);
export const wasRemoved = (accountId: string) => removed.has(accountId);

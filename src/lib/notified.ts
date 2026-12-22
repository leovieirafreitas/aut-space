import "server-only";

/*
  A Meta está avisando na hora? Enquanto os avisos de uma conta chegam, ler a conta é só uma conferência, de 5 em
  5 minutos: menos pedidos à Meta (que bloqueia o aplicativo que pergunta demais) e menos consultas ao banco.
  Se a leitura acha alguém que a Meta não avisou, desconfia dos avisos por um tempo e volta ao ritmo de sempre.
  Fica na memória: depois de reiniciar, a leitura segue no ritmo de sempre até chegar o primeiro aviso.
*/

export type NoticeKind = "comment" | "message";

/** Sem nenhum aviso por este tempo, não dá mais para saber se eles continuam ligados. */
const TRUST_MS = 24 * 60 * 60_000;
/** Depois de um aviso que não veio. */
const DISTRUST_MS = 6 * 60 * 60_000;

const lastNotice = new Map<string, number>();
const distrustUntil = new Map<string, number>();
const key = (igUserId: string, kind: NoticeKind) => `${igUserId} ${kind}`;

/** Chegou um aviso desta conta. */
export function noticeArrived(igUserId: string, kind: NoticeKind) {
  const id = key(igUserId, kind);
  // Uma linha por tipo depois de o servidor ligar: a prova de que a Meta está avisando.
  if (!lastNotice.has(id)) console.log(`[na hora] chegou o primeiro aviso de ${kind === "comment" ? "comentário" : "direct"} da conta ${igUserId}.`);
  lastNotice.set(id, Date.now());
}

/** A leitura achou alguém que a Meta deveria ter avisado e não avisou. */
export function noticeMissed(igUserId: string, kind: NoticeKind) {
  if (!isNotified(igUserId, kind)) return;
  distrustUntil.set(key(igUserId, kind), Date.now() + DISTRUST_MS);
  const what = kind === "comment" ? "um comentário" : "uma mensagem";
  console.warn(`[gatilhos] a leitura achou ${what} que a Meta não avisou: por 6 h, lê no ritmo de sempre.`);
}

/** Dá para confiar que a Meta avisa tudo que acontece nesta conta? */
export function isNotified(igUserId: string, kind: NoticeKind): boolean {
  const id = key(igUserId, kind);
  return Date.now() - (lastNotice.get(id) ?? 0) < TRUST_MS && Date.now() >= (distrustUntil.get(id) ?? 0);
}

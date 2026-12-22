import "server-only";

/*
  Filas em memória, para o aviso na hora (webhook) e a leitura conviverem no mesmo servidor.
  - Uma fila por pessoa: o comentário dela termina de ser atendido antes de o toque em "Já segui" começar,
    e dois comentários da mesma pessoa nunca são respondidos ao mesmo tempo.
  - Um limite geral: num post que viraliza, os avisos são atendidos alguns por vez. Quem mandou mensagem passa na
    frente de quem comentou, porque está com a conversa aberta esperando o link.
  Ficam em globalThis porque o Next carrega uma cópia deste arquivo para as rotas e outra para as páginas e ações.
  Quem garante que nada sai em dobro entre servidores continua sendo o banco (reserva do comentário, trava do portão).
*/

type Shared = { lanes: Map<string, Promise<void>>; running: number; first: (() => void)[]; others: (() => void)[] };
const store = globalThis as typeof globalThis & { __autSpaceLanes?: Shared };
const shared: Shared = (store.__autSpaceLanes ??= { lanes: new Map(), running: 0, first: [], others: [] });

/** Quantos avisos são atendidos ao mesmo tempo. */
const MAX_AT_ONCE = 8;

/** Chave da fila de uma pessoa numa conta. */
export const personLane = (igUserId: string, personId: string) => `${igUserId}:${personId}`;

/** Alguém já está cuidando desta pessoa agora? */
export const laneBusy = (key: string) => shared.lanes.has(key);

/** Espera a vez da pessoa e roda. Nunca chame uma dentro da outra com a mesma chave: as duas ficariam esperando. */
export async function inLane<T>(key: string, work: () => Promise<T>): Promise<T> {
  const run = (shared.lanes.get(key) ?? Promise.resolve()).then(work);
  const done = run.then(
    () => {},
    () => {},
  );
  shared.lanes.set(key, done);
  try {
    return await run;
  } finally {
    if (shared.lanes.get(key) === done) shared.lanes.delete(key);
  }
}

/** Espera uma vaga e roda, por ordem de chegada. `first`: passa na frente de quem não tem pressa. */
export async function withSlot<T>(work: () => Promise<T>, options: { first?: boolean } = {}): Promise<T> {
  if (shared.running < MAX_AT_ONCE) shared.running++;
  else await new Promise<void>((resolve) => (options.first ? shared.first : shared.others).push(resolve));
  try {
    return await work();
  } finally {
    // Quem termina passa a vaga para o próximo.
    const next = shared.first.shift() ?? shared.others.shift();
    if (next) next();
    else shared.running--;
  }
}

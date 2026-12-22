import "server-only";
import { db } from "./db";
import { decryptSecret } from "./crypto";
import {
  InstagramApiError,
  getMetaUsage,
  getFollowStatus,
  listComments,
  listRecentCommentsByMedia,
  listConversations,
  replyToComment,
  sendMessage,
  sendPrivateReply,
  buttonTemplate,
  type ConversationSummary,
  type InstagramComment,
  type LinkButton,
} from "./instagram";
import { inLane, laneBusy, personLane } from "./lanes";
import { findKeyword, normalize, renderTemplate } from "./matching";
import { isNotified, noticeMissed, type NoticeKind } from "./notified";
import { wasRemoved } from "./removed";

/*
  Motor dos gatilhos (Fase 1). Dois caminhos usam as mesmas regras, que ficam todas aqui:
  - o aviso na hora (instant.ts): a Meta avisa cada comentário e cada direct, e a pessoa é atendida em segundos;
  - a leitura (runAutomations): a rede de segurança, para o que a Meta não avisou ou atrasou. O banco chama de minuto
    em minuto (pg_cron → /api/cron/run-automations), e cada rodada só faz o que estiver na hora.

  A Meta limita os pedidos por hora do aplicativo, e estourar bloqueia tudo. Por isso a leitura pergunta pouco:
  - com os avisos chegando, o direct e os comentários são lidos a cada 5 min, só para conferir;
  - sem os avisos, o direct a cada 30 s e os comentários a cada 1 min (menos, quando o medidor da Meta sobe);
  - UMA chamada traz os comentários novos de todos os posts recentes da conta.

  Cada comentário com a palavra-chave tem um registro só no banco (comment_id é único), que é também a reserva dele:
  nunca é atendido duas vezes. Recebe o direct e a resposta pública, e a pessoa entra nos contatos. O que a leitura
  acha, e quem não pode ser atendido na hora (limite por hora, pausa pedida pela Meta, falha passageira), espera na
  fila: o próprio registro, com o motivo da espera. Ela é atendida a cada rodada, por ordem de chegada.

  Portão de seguidor (modelos follow_gate e gift_followers):
  - no comentário, confere se a pessoa segue a conta: segue → manda o link; não segue → manda o pedido
    para seguir e responder no direct, e abre um "portão" para ela;
  - a cada leitura do direct, olha as conversas: quem respondeu abre 24h de conversa (regra da Meta).
    Nessa janela, confere se já segue e manda o link assim que seguir. Tocou sem seguir: um lembrete, e só um.
*/

const DAY = 24 * 60 * 60 * 1000;
/** A Meta aceita resposta privada até 7 dias depois do comentário. */
const PRIVATE_REPLY_WINDOW = 7 * DAY;
/** A Meta aceita 750 respostas privadas por hora por conta: usamos no máximo 700 na última hora. */
const MAX_PRIVATE_REPLIES_PER_HOUR = 700;
/** Teto por rodada, para cada rodada terminar rápido. */
const MAX_DMS_PER_ACCOUNT_PER_RUN = 40;
/** Releitura de segurança: volta 15 minutos antes da última leitura. */
const OVERLAP_MS = 15 * 60 * 1000;
/** Lendo um post sozinho: no máximo 40 páginas (2.000 comentários novos) de uma vez. */
const MAX_PAGES = 40;
/** Janela de conversa da Meta depois da última mensagem da pessoa (com 5 min de folga). */
const MESSAGING_WINDOW = DAY - 5 * 60 * 1000;
/** Portão aberto há mais de 7 dias sem seguir é encerrado. */
const GATE_TTL = 7 * DAY;
/** Depois do "Já segui", reconfere em silêncio por este tempo antes de mandar o lembrete. */
const NUDGE_GRACE_MS = 8_000;
/** Trava de uma pessoa enquanto é atendida: maior que o tempo limite dos envios à Meta (SEND_TIMEOUT_MS, 2 tentativas). */
const PERSON_LOCK_MS = 75_000;
/**
 * O banco (pg_cron + engine_tick) chama o motor 1 vez por minuto, ou a cada 30 s quando há movimento.
 * Os intervalos abaixo valem por tempo, não por número de chamadas, e têm folga de alguns segundos:
 * uma chamada que chega 1 s adiantada não pode pular a leitura e dobrar a espera.
 */
const SLACK_MS = 10_000;
/** De quanto em quanto tempo o direct é lido, conforme o medidor da Meta. */
const DIRECT_EVERY_MS = { normal: 30_000, devagar: 60_000, essencial: 2 * 60_000 } as const;
/** De quanto em quanto tempo os comentários da conta são lidos (uma chamada para todos os posts recentes). */
const COMMENTS_EVERY_MS = { normal: 60_000, devagar: 2 * 60_000, essencial: 5 * 60_000 } as const;
/** Os dois, quando a Meta está avisando na hora: a leitura é só uma conferência. */
const NOTIFIED_EVERY_MS = 5 * 60_000;
/** Post antigo, que não vem na lista dos recentes (ou quando a lista falha): lido sozinho, com esta frequência. */
const OLD_POST_EVERY_MS = { normal: 30 * 60_000, devagar: 60 * 60_000, essencial: 2 * 60 * 60_000 } as const;
/** Depois do "Já segui": confere se seguiu a cada leitura do direct por 2 min; depois, a cada 2 min. */
const GATE_QUICK_CHECK_MS = 2 * 60_000;
const GATE_SLOW_CHECK_INTERVAL = 2 * 60_000;

const GATE_TEMPLATES = new Set(["follow_gate", "gift_followers"]);
/** Botão de resposta rápida do portão. Tocar nele vira uma mensagem da pessoa na conversa. */
export const GATE_BUTTON = "Já segui ✅";
const GATE_BUTTON_FALLBACK = '\n\nDepois de seguir, me responde "Já segui" aqui 👇';
const isGate = (template: string) => GATE_TEMPLATES.has(template);
export const STORY_TEMPLATE = "story_reply";
/** Quantas pessoas da fila são atendidas (ou posts lidos) ao mesmo tempo. */
const AT_ONCE = 8;
/** Só o toque em "Já segui" (ou a pessoa escrevendo "segui") faz o sistema responder no portão. */
export const isGateTap = (text: string | null) => text != null && normalize(text).includes("segui");
/** Depois do último "Já segui", confere se a pessoa seguiu por até 15 min (só leitura, nenhuma mensagem). */
const GATE_CHECK_AFTER_TAP_MS = 15 * 60 * 1000;

/** Conversas do direct, lidas uma vez por conta em cada rodada e divididas entre story, portão e mensagem seguinte. */
type DirectCache = {
  readings: Map<string, Promise<ConversationSummary[]>>;
  /** Contas em que a leitura parou no meio. */
  incomplete: Set<string>;
};

/** Até quando o direct de cada conta já foi lido e atendido. Ao ligar, vale a última leitura dos comentários. */
const directSeen = new Map<string, number>();
/** A leitura do direct volta 5 min além do ponto em que a última parou. */
const DIRECT_OVERLAP_MS = 5 * 60 * 1000;
/** No máximo 250 conversas por leitura. */
const MAX_DIRECT_PAGES = 10;

function recentDirect(cache: DirectCache, token: string, igUserId: string, accountId: string): Promise<ConversationSummary[]> {
  let reading = cache.readings.get(accountId);
  if (!reading) {
    reading = readConversations(cache, token, igUserId, accountId);
    cache.readings.set(accountId, reading);
  }
  return reading;
}

/**
 * Lê o direct da conta, da conversa mais nova até onde a última leitura parou. Quem responde um story ou toca em
 * "Já segui" sobe para o topo da lista: quase sempre basta a primeira página, que é UMA chamada.
 */
async function readConversations(cache: DirectCache, token: string, igUserId: string, accountId: string) {
  const seen = directSeen.get(accountId) ?? 0;
  const since = Math.max(seen - DIRECT_OVERLAP_MS, Date.now() - MESSAGING_WINDOW);
  // Faz tempo que não lê: a pessoa pode ter escrito outras mensagens depois do toque.
  const messages = Date.now() - seen > 2 * 60_000 ? 10 : 4;
  const conversations: ConversationSummary[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_DIRECT_PAGES; page++) {
    try {
      const result = await listConversations(token, igUserId, messages, after);
      conversations.push(...result.conversations);
      const oldest = result.conversations.at(-1)?.updatedTime;
      if (!result.next || !oldest || new Date(oldest).getTime() < since) return conversations;
      after = result.next;
    } catch (err) {
      cache.incomplete.add(accountId);
      noteRateLimit(err);
      if (page === 0) throw err;
      // Atende quem já veio. A próxima leitura volta até onde esta devia ter chegado.
      console.error("[gatilhos] a leitura do direct parou no meio:", errorMessage(err));
      return conversations;
    }
  }
  return conversations;
}

export type AutomationRow = {
  id: string;
  account_id: string;
  media_id: string;
  keywords: string[];
  template: string;
  dm_text: string;
  link_url: string | null;
  buttons: { label: string; url: string }[] | null;
  followup_text: string | null;
  followup_buttons: { label: string; url: string }[] | null;
  followup_label: string | null;
  public_reply_text: string | null;
  gate_text: string | null;
  nudge_text: string | null;
  starts_at: string;
  last_polled_at: string | null;
  created_at?: string;
  accounts: {
    id: string;
    ig_user_id: string;
    username: string;
    status: string;
    meta_paused_until?: string | null;
    meta_pause_level?: number | null;
  } | null;
};

/**
 * Leitura leve dos fluxos: sem os textos e sem o token. Os textos só são carregados quando há comentário ou resposta
 * para atender (loadConfigs), e o token só quando vai falar com a Meta. Mandar tudo sempre era a maior parte do
 * tráfego de saída do Supabase.
 */
const LIGHT_AUTOMATION_COLUMNS =
  "id, account_id, media_id, template, keywords, starts_at, last_polled_at, created_at, accounts(id, ig_user_id, username, status, meta_paused_until, meta_pause_level)";
/** Os textos do fluxo. */
export const TEXT_COLUMNS =
  "dm_text, link_url, buttons, followup_text, followup_buttons, followup_label, public_reply_text, gate_text, nudge_text";

/** Completa os fluxos com os textos (uma consulta para todos que ainda não têm). */
async function loadConfigs(flows: AutomationRow[]) {
  const missing = flows.filter((f) => f.dm_text === undefined);
  if (missing.length === 0) return;
  const { data, error } = await db()
    .from("automations")
    .select(`id, ${TEXT_COLUMNS}`)
    .in("id", missing.map((f) => f.id))
    .returns<(Partial<AutomationRow> & { id: string })[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  const byId = new Map((data ?? []).map((row) => [row.id, row]));
  for (const flow of missing) Object.assign(flow, byId.get(flow.id) ?? {});
}

/** Token da conta (decifrado uma vez por rodada). */
async function accountToken(tokens: Map<string, string>, accountId: string): Promise<string> {
  const cached = tokens.get(accountId);
  if (cached) return cached;
  const { data, error } = await db()
    .from("accounts")
    .select("access_token_enc")
    .eq("id", accountId)
    .single<{ access_token_enc: string }>();
  if (error || !data) throw new Error(`Supabase: ${error?.message ?? "conta não encontrada"}`);
  const token = decryptSecret(data.access_token_enc);
  tokens.set(accountId, token);
  return token;
}

export type EngineReport = {
  startedAt: string;
  automations: number;
  matched: number;
  sent: number;
  failed: number;
  duplicates: number;
  /** Pessoas que receberam o pedido para seguir. */
  gated: number;
  /** Links liberados depois que a pessoa seguiu (pelo direct). */
  gateDelivered: number;
  /** Lembretes enviados para quem respondeu sem seguir. */
  gateNudged: number;
  /** Mensagens seguintes enviadas. */
  followups: number;
  /** Posts antigos que não foram lidos nesta rodada para poupar pedidos à Meta. */
  skippedPace?: number;
  /** Medidor da Meta no fim da rodada (% do limite usado). */
  metaUsagePct?: number;
  /** Quanto tempo (ms) cada etapa levou, para diagnóstico. */
  timings?: Record<string, number>;
  errors: { automationId: string; error: string }[];
};

export const newReport = (): EngineReport => ({
  startedAt: new Date().toISOString(),
  automations: 0,
  matched: 0,
  sent: 0,
  failed: 0,
  duplicates: 0,
  gated: 0,
  gateDelivered: 0,
  gateNudged: 0,
  followups: 0,
  errors: [],
});

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A Meta não encontra o post: foi apagado ou arquivado (ou o app perdeu o acesso à conta, e ela responde igual). */
const postIsGone = (err: unknown) =>
  err instanceof InstagramApiError && err.code === 100 && (err.subcode === 33 || /does not exist/i.test(err.message));

/**
 * Fluxos cuja última leitura do post falhou (ex.: post apagado) e quando. Sem isto, a leitura insistiria neles a cada
 * minuto, porque uma leitura com erro não conta como feita (o comentário que não foi lido não pode ser pulado).
 */
const failedReads = new Map<string, { at: number; temporary: boolean }>();
/** Se a falha foi passageira, o post é lido de novo logo. */
const READ_AGAIN_MS = 5 * 60_000;

/** A Meta recusou por excesso de pedidos: nada fala com ela até este instante. */
let metaPausedUntil = 0;
/** Até quando esperar: vale a recusa dela ou o que o medidor diz, o que for mais tarde. */
const pausedUntil = () => Math.max(metaPausedUntil, getMetaUsage().blockedUntil);
const isPaused = () => Date.now() < pausedUntil();

/** A Meta recusou porque o comentário já recebeu resposta privada: a mensagem já foi entregue antes. */
const alreadyReplied = (err: unknown) =>
  /já tem uma resposta|already (been )?replied|already has a (private )?reply/i.test(errorMessage(err));

/** Nível da pausa (cada novo bloqueio seguido dobra o tempo: 5, 10, 20, 40, 60 min). */
let metaPauseLevel = 0;
/** A pausa sendo gravada no banco agora. */
let pauseSaved: PromiseLike<unknown> | null = null;

/**
 * Espera a pausa ser gravada, se houve uma. Devolve se houve. Depois esquece: o servidor fica ligado por semanas,
 * e lembrar dela para sempre impediria o nível de voltar ao zero.
 */
export async function pauseWasSaved(): Promise<boolean> {
  const saving = pauseSaved;
  if (!saving) return false;
  await saving;
  if (pauseSaved === saving) pauseSaved = null;
  return true;
}

/** Códigos da Meta para excesso de pedidos: do aplicativo (4, 17, 32, 613) e da conta (80002 Instagram, 80006 direct). */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80002, 80006]);

const isRateLimit = (err: unknown) =>
  (err instanceof InstagramApiError && err.code !== undefined && RATE_LIMIT_CODES.has(err.code)) ||
  /\(#(4|17|32|613)\)|request limit|rate limit/i.test(errorMessage(err));

/** A Meta não respondeu (rede fora, demorou demais, resposta cortada ou 5xx sem explicação). Não se sabe se o pedido valeu. */
const noAnswer = (err: unknown) =>
  !(err instanceof InstagramApiError) || (err.code === undefined && (err.status < 400 || err.status >= 500));

/** O pedido não chegou: a conexão nem abriu, ou a Meta avisou que está fora do ar. Com certeza nada saiu. */
const neverArrived = (err: unknown) =>
  (err instanceof InstagramApiError && err.code === undefined && err.status === 503) ||
  /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)$/.test(
    String((err as { cause?: { code?: unknown } } | null)?.cause?.code),
  );

/** A Meta demorou mais do que esperamos: ela ainda pode estar cuidando do pedido. */
const timedOut = (err: unknown) => err instanceof Error && err.name === "TimeoutError";

/** Falha passageira da Meta: não respondeu, ou respondeu que está com problema (códigos 1 e 2). Vale repetir depois. */
const isTemporary = (err: unknown) => noAnswer(err) || (err instanceof InstagramApiError && (err.code === 1 || err.code === 2));

/** A Meta não aceita mais o acesso da conta: só resolve conectando de novo. */
const tokenRefused = (err: unknown) => err instanceof InstagramApiError && err.code === 190;

/**
 * A Meta respondeu que não aceita ESTA mensagem (botão, formato…): vale tentar uma versão mais simples. O código 1
 * (erro desconhecido) também pode ser o formato; o código 2 é "tente mais tarde", e insistir só gastaria pedidos.
 */
const messageRefused = (err: unknown) =>
  !noAnswer(err) &&
  !isRateLimit(err) &&
  !tokenRefused(err) &&
  !alreadyReplied(err) &&
  !refusedForNow(err) &&
  !(err instanceof InstagramApiError && err.code === 2);

/** Num pico de comentários, a Meta às vezes recusa por um tempo o primeiro direct de quem nunca falou com a conta. */
const refusedForNow = (err: unknown) => err instanceof InstagramApiError && err.code === 100 && err.subcode === 2534001;

/** Erro de limite de pedidos da Meta? Se for, pausa tudo que fala com a Meta, em todos os servidores. */
export function noteRateLimit(err: unknown): boolean {
  const limited = isRateLimit(err);
  if (limited && Date.now() >= metaPausedUntil - 5_000) {
    // A Meta orienta parar de vez: chamar durante o bloqueio só aumenta a conta e prolonga o bloqueio.
    const minutes = Math.min(60, 5 * 2 ** metaPauseLevel);
    metaPausedUntil = Math.max(Date.now() + minutes * 60_000, getMetaUsage().blockedUntil);
    metaPauseLevel = Math.min(metaPauseLevel + 1, 5);
    pauseSaved = db()
      .from("accounts")
      .update({ meta_paused_until: new Date(metaPausedUntil).toISOString(), meta_pause_level: metaPauseLevel })
      .neq("status", "expired")
      .then(() => null, () => null);
  }
  return limited;
}

type PauseColumns = { status: string; meta_paused_until?: string | null; meta_pause_level?: number | null };

/** Aplica a pausa lida junto com os fluxos (accounts.meta_paused_until / meta_pause_level). */
export function applyMetaPause(accounts: (PauseColumns | null)[]) {
  let level = 0;
  for (const account of accounts) {
    if (!account || account.status === "expired") continue;
    if (account.meta_paused_until) metaPausedUntil = Math.max(metaPausedUntil, new Date(account.meta_paused_until).getTime());
    level = Math.max(level, account.meta_pause_level ?? 0);
  }
  // O nível é o do banco (a rodada sem bloqueio zera lá), menos enquanto uma pausa daqui ainda está sendo gravada.
  metaPauseLevel = pauseSaved ? Math.max(metaPauseLevel, level) : level;
}

/** Uma rodada inteira sem bloqueio depois de uma pausa: volta o nível ao zero. */
async function clearMetaPauseLevel() {
  if (metaPauseLevel === 0 || Date.now() < metaPausedUntil) return;
  metaPauseLevel = 0;
  await db().from("accounts").update({ meta_pause_level: 0 }).neq("status", "expired");
}

/**
 * Ritmo conforme o medidor da Meta: quanto do limite de pedidos já foi usado.
 *  - até 50%: normal;
 *  - 50 a 75%: devagar;
 *  - acima de 75%: só o essencial;
 *  - bloqueado: nada até liberar.
 */
export function metaPace(): "normal" | "devagar" | "essencial" | "parado" {
  if (isPaused()) return "parado";
  const { pct } = getMetaUsage();
  if (pct >= 75) return "essencial";
  if (pct >= 50) return "devagar";
  return "normal";
}

/** Contas com fluxo ativo, na última vez que os fluxos foram carregados. */
type WatchedAccount = { id: string; ig_user_id: string };
let watched: WatchedAccount[] = [];
/** Quando o direct e os comentários foram lidos pela última vez. Na memória: ao ligar, o servidor lê tudo. */
const lastRead = { direct: 0, comments: 0 };
/** O último "Já segui" que chegou. Enquanto for recente, tem gente sendo conferida. */
let lastTapAt = Date.now();
/** Pode ter gente na fila? Ao ligar, o servidor não sabe o que ficou para trás. */
let someoneWaiting = true;

/** A Meta está avisando na hora em todas as contas? Então a leitura é só uma conferência. */
const allNotified = (kind: NoticeKind) => watched.length > 0 && watched.every((a) => isNotified(a.ig_user_id, kind));

/**
 * A leitura achou alguém que nenhum aviso trouxe. Só conta se já deu tempo de o aviso chegar, e se não foi porque
 * a Meta tinha pedido para esperar.
 */
function foundWithoutNotice(igUserId: string, kind: NoticeKind, happenedAt: number) {
  const now = Date.now();
  if (now - happenedAt > 60_000 && now - pausedUntil() > OVERLAP_MS) noticeMissed(igUserId, kind);
}

/**
 * Na pausa ninguém confere quem segue, e os 15 min depois do toque podem acabar. Quem tocou há pouco volta a contar
 * como "ninguém conferiu ainda", para ser conferido assim que a Meta liberar.
 */
async function keepRecentTaps() {
  const recent = GATE_CHECK_AFTER_TAP_MS + 60_000;
  if (Date.now() - lastTapAt > recent) return;
  await db()
    .from("follow_gates")
    .update({ last_checked_at: null })
    .in("status", ["waiting_reply", "waiting_follow"])
    .not("last_checked_at", "is", null)
    .gt("last_user_message_at", new Date(Date.now() - recent).toISOString());
}

/** Uma rodada: faz o que estiver na hora em todos os fluxos ativos, ou tudo em um só (botão "Verificar agora"). */
export async function runAutomations(options: { automationId?: string } = {}): Promise<EngineReport> {
  const report = newReport();
  const pace = metaPace();
  if (pace === "parado") {
    await keepRecentTaps();
    return report;
  }

  /** "Verificar agora" ignora o ritmo (mas nunca o bloqueio da Meta). */
  const manual = options.automationId !== undefined;
  const due = (last: number, everyMs: number) => manual || Date.now() - last >= everyMs - SLACK_MS;
  const readDirect = due(lastRead.direct, allNotified("message") ? NOTIFIED_EVERY_MS : DIRECT_EVERY_MS[pace]);
  const readPosts = due(lastRead.comments, allNotified("comment") ? NOTIFIED_EVERY_MS : COMMENTS_EVERY_MS[pace]);
  const checkGates = Date.now() - lastTapAt < GATE_CHECK_AFTER_TAP_MS + 60_000;

  const tokens = new Map<string, string>();
  const timings: Record<string, number> = {};
  report.timings = timings;
  /** Uma etapa que falha não impede as outras. Devolve se deu certo. */
  const step = async (label: string, work: () => Promise<void>) => {
    const start = Date.now();
    let ok = true;
    try {
      await work();
    } catch (err) {
      ok = false;
      report.errors.push({ automationId: options.automationId ?? label, error: errorMessage(err) });
    }
    timings[label] = (timings[label] ?? 0) + (Date.now() - start);
    return ok;
  };

  if (!readDirect && !readPosts && !someoneWaiting) {
    // Nada para ler: no máximo reconfere quem tocou em "Já segui" há pouco. Sem ninguém, não consulta nem o banco.
    if (checkGates) await step("portao", () => runFollowGates(report, tokens, watched, null));
    return report;
  }

  // Marca antes de ler, para outra rodada que comece agora não ler de novo.
  const before = { ...lastRead };
  if (!manual && readDirect) lastRead.direct = Date.now();
  if (!manual && readPosts) lastRead.comments = Date.now();

  let query = db().from("automations").select(LIGHT_AUTOMATION_COLUMNS).eq("active", true).order("created_at");
  if (options.automationId) query = query.eq("id", options.automationId);
  const { data, error } = await query.returns<AutomationRow[]>();
  if (error) {
    Object.assign(lastRead, before);
    throw new Error(`Supabase: ${error.message}`);
  }
  const flows = (data ?? []).filter((flow) => flow.accounts && flow.accounts.status !== "expired");
  const accounts = [...new Map(flows.map((flow) => [flow.account_id, flow.accounts!])).values()];
  if (!manual) watched = accounts.map(({ id, ig_user_id }) => ({ id, ig_user_id }));
  // A pausa compartilhada entre servidores vem junto com os fluxos.
  applyMetaPause(accounts);
  if (flows.length === 0 || isPaused()) return report;

  // 1º o direct, que é onde a pessoa está esperando: resposta a story, "Já segui" e mensagem seguinte.
  if (readDirect) {
    // As três etapas olham as mesmas conversas: uma leitura só por conta, por rodada.
    const cache: DirectCache = { readings: new Map(), incomplete: new Set() };
    const startedAt = Date.now();
    for (const { id } of accounts) {
      if (directSeen.has(id)) continue;
      const reads = flows.map((flow) => (flow.account_id === id && flow.last_polled_at ? new Date(flow.last_polled_at).getTime() : 0));
      directSeen.set(id, Math.max(...reads));
    }
    const stories = flows.filter((flow) => flow.template === STORY_TEMPLATE);
    const done = [
      await step("story", () => runStoryReplies(report, tokens, stories, cache)),
      await step("portao", () => runFollowGates(report, tokens, accounts, cache, options.automationId)),
      await step("seguinte", () => runFollowups(report, tokens, cache, options.automationId)),
    ];
    // Tudo lido e atendido (ou ninguém esperava nada): a próxima leitura volta só até aqui.
    if (!manual && !isPaused() && done.every(Boolean)) {
      for (const { id } of accounts) if (!cache.incomplete.has(id)) directSeen.set(id, startedAt);
    }
  } else if (checkGates) {
    await step("portao", () => runFollowGates(report, tokens, accounts, null));
  }

  // 2º os comentários: a leitura põe os novos na fila, e a fila é atendida por ordem de chegada.
  const commentFlows = flows.filter((flow) => flow.template !== STORY_TEMPLATE);
  report.automations += commentFlows.length;
  if (manual) {
    for (const flow of commentFlows) await step("comentarios", () => readPost(report, tokens, flow));
  } else if (readPosts) {
    for (const account of accounts) {
      const own = commentFlows.filter((flow) => flow.account_id === account.id);
      if (own.length > 0) await step("comentarios", () => readAccount(report, tokens, own));
    }
  }
  await step("fila", () => attendQueue(report, tokens, flows, options.automationId));

  report.metaUsagePct = getMetaUsage().pct;
  if (!(await pauseWasSaved()) && report.errors.length === 0) await clearMetaPauseLevel();

  return report;
}

/** Faz o trabalho de cada item, alguns ao mesmo tempo, começando pelos primeiros da lista. Um erro não para os outros. */
async function inParallel<T>(items: T[], work: (item: T) => Promise<void>) {
  const queue = [...items];
  const errors: unknown[] = [];
  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      try {
        await work(next);
      } catch (err) {
        errors.push(err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
  if (errors.length > 0) throw errors[0];
}

/* ---------- Leitura dos comentários ---------- */

/** Um comentário que o fluxo atende. */
export type MatchedComment = { flow: AutomationRow; comment: InstagramComment; keyword: string };

/** Os comentários que o fluxo atende: os de outras pessoas, com a palavra-chave. */
export const matching = (flow: AutomationRow, comments: InstagramComment[]): MatchedComment[] =>
  comments.flatMap((comment) => {
    if (comment.fromId === flow.accounts?.ig_user_id || comment.username === flow.accounts?.username) return [];
    const keyword = findKeyword(comment.text, flow.keywords);
    return keyword ? [{ flow, comment, keyword }] : [];
  });

/**
 * Lê os comentários novos de uma conta e põe na fila os que têm a palavra-chave. UMA chamada traz os mais novos de
 * todos os posts recentes. Post antigo, ou com mais comentários do que a lista traz, é lido sozinho.
 */
async function readAccount(report: EngineReport, tokens: Map<string, string>, flows: AutomationRow[]) {
  // A leitura do direct, logo antes, pode ter esbarrado no limite da Meta.
  if (isPaused()) return;
  const account = flows[0].accounts!;
  const readAt = new Date();
  let recent: Awaited<ReturnType<typeof listRecentCommentsByMedia>> | null = null;
  try {
    recent = await listRecentCommentsByMedia(await accountToken(tokens, account.id), account.ig_user_id);
  } catch (err) {
    report.errors.push({ automationId: `conta ${account.id}`, error: `Comentários: ${errorMessage(err)}` });
    noteRateLimit(err);
    // Se a lista falhou por outro motivo, os fluxos são lidos um a um, devagar (abaixo).
  }
  const pace = metaPace();
  if (pace === "parado") return;

  const oldPostEveryMs = OLD_POST_EVERY_MS[isNotified(account.ig_user_id, "comment") ? "essencial" : pace];
  const alone: AutomationRow[] = [];
  const read: string[] = [];
  const found: MatchedComment[] = [];
  for (const flow of flows) {
    const entry = recent?.get(flow.media_id);
    if (!entry) {
      const failed = failedReads.get(flow.id);
      const triedAt = Math.max(flow.last_polled_at ? new Date(flow.last_polled_at).getTime() : 0, failed?.at ?? 0);
      if (Date.now() - triedAt >= (failed?.temporary ? READ_AGAIN_MS : oldPostEveryMs)) alone.push(flow);
      else report.skippedPace = (report.skippedPace ?? 0) + 1;
      continue;
    }
    const cutoff = commentCutoff(flow);
    const fresh = entry.comments.filter((c) => new Date(c.timestamp).getTime() >= cutoff);
    if (entry.more && fresh.length > 0 && fresh.length === entry.comments.length) {
      alone.push(flow);
    } else {
      found.push(...matching(flow, fresh));
      read.push(flow.id);
    }
  }

  await queueFound(found);
  // Todos os fluxos que vieram na lista foram lidos: registra numa operação só.
  if (read.length > 0) {
    await db().from("automations").update({ last_polled_at: readAt.toISOString(), last_error: null }).in("id", read);
  }
  await inParallel(alone, (flow) => readPost(report, tokens, flow));
}

/** Lê um post sozinho e põe na fila os comentários novos que têm a palavra-chave. */
async function readPost(report: EngineReport, tokens: Map<string, string>, flow: AutomationRow) {
  if (isPaused()) return;
  const readAt = new Date();
  try {
    await queueFound(matching(flow, await fetchNewComments(await accountToken(tokens, flow.account_id), flow)));
    await db().from("automations").update({ last_polled_at: readAt.toISOString(), last_error: null }).eq("id", flow.id);
    failedReads.delete(flow.id);
  } catch (err) {
    noteRateLimit(err);
    failedReads.set(flow.id, { at: Date.now(), temporary: isTemporary(err) || isRateLimit(err) });
    const message = postIsGone(err)
      ? "O Instagram não encontra este post: ele foi apagado ou arquivado, ou o app perdeu o acesso à conta."
      : errorMessage(err);
    report.errors.push({ automationId: flow.id, error: message });
    await db().from("automations").update({ last_error: message }).eq("id", flow.id);
  }
}

/** Põe na fila o que a leitura achou, e repara se algum deles devia ter vindo por aviso. */
async function queueFound(found: MatchedComment[]) {
  const added = await enqueue(found, WAITING.turn);
  for (const { flow, comment } of added) {
    foundWithoutNotice(flow.accounts!.ig_user_id, "comment", new Date(comment.timestamp).getTime());
  }
}

/* ---------- Fila de comentários ---------- */

/**
 * Por que um comentário está na fila (aparece no painel). Na fila = "pending" com motivo. "pending" sem motivo é quem
 * está sendo atendido agora ou, se já faz 5 minutos, quem ficou pela metade porque o servidor reiniciou.
 */
export const WAITING = {
  turn: "Esperando a vez: sai assim que houver vaga.",
  meta: "A Meta pediu para esperar: sai assim que ela liberar.",
  access: "A conta perdeu o acesso à Meta: entre de novo em Contas.",
  failure: "A Meta não respondeu: vai tentar de novo em alguns minutos.",
  refused: "A Meta recusou por enquanto: nova tentativa em 30 minutos.",
  database: "O banco falhou no meio do envio: vai tentar de novo em alguns minutos.",
} as const;
const INTERRUPTED_MS = 5 * 60_000;
const REFUSED_MS = 30 * 60_000;
/** Falhas seguidas que param a fila da conta por uns minutos: a Meta está com problema, e insistir gastaria o limite. */
const FAILURES_IN_A_ROW = 3;
const QUEUE_REST_MINUTES = 5;

type WaitingRow = {
  id: string;
  automation_id: string;
  account_id: string;
  comment_id: string;
  commenter_id: string | null;
  commenter_username: string | null;
  comment_text: string | null;
  commented_at: string | null;
  keyword: string | null;
  dm_error: string | null;
  updated_at: string;
};

/** O registro de um comentário, como ele entra no banco. */
const runRow = ({ flow, comment, keyword }: MatchedComment) => ({
  automation_id: flow.id,
  account_id: flow.account_id,
  comment_id: comment.id,
  media_id: flow.media_id,
  commenter_id: comment.fromId,
  commenter_username: comment.username,
  comment_text: comment.text,
  commented_at: comment.timestamp || null,
  keyword,
});

/**
 * Comentários que já têm registro no banco. A leitura volta 15 min a cada vez e reencontra os mesmos: sem isto, cada
 * reencontro custaria uma consulta.
 */
const handled = new Set<string>();
function rememberHandled(commentId: string) {
  if (handled.size >= 10_000) handled.clear();
  handled.add(commentId);
}

/** Põe comentários na fila. Quem já tem registro não muda. Devolve os que entraram agora. */
export async function enqueue(list: MatchedComment[], reason: string): Promise<MatchedComment[]> {
  const unknown = list.filter(({ comment }) => !handled.has(comment.id));
  if (unknown.length === 0) return [];
  someoneWaiting = true;
  const { data, error } = await db()
    .from("automation_runs")
    .upsert(
      unknown.map((item) => ({ ...runRow(item), dm_error: reason })),
      { onConflict: "comment_id", ignoreDuplicates: true },
    )
    .select("comment_id")
    .returns<{ comment_id: string }[]>();
  // De novo, agora que está gravado: uma rodada pode ter olhado a fila no meio da gravação e não ter visto ninguém.
  someoneWaiting = true;
  if (error) throw new Error(`Supabase: ${error.message}`);
  const added = new Set((data ?? []).map((row) => row.comment_id));
  for (const { comment } of unknown) rememberHandled(comment.id);
  return unknown.filter(({ comment }) => added.has(comment.id));
}

/** Quem da conta já pode ser atendido, do mais antigo para o mais novo. */
async function loadQueue(accountId: string, automationId?: string): Promise<WaitingRow[]> {
  const before = (ms: number) => new Date(Date.now() - ms).toISOString();
  let query = db()
    .from("automation_runs")
    .select(
      "id, automation_id, account_id, comment_id, commenter_id, commenter_username, comment_text, commented_at, keyword, dm_error, updated_at, automations!inner(active)",
    )
    .eq("account_id", accountId)
    .eq("dm_status", "pending")
    .eq("automations.active", true)
    // Quem ainda tem de esperar fica de fora aqui, para não ocupar o lugar dos outros na lista.
    .or(
      [
        `dm_error.neq."${WAITING.refused}"`,
        `and(dm_error.is.null,updated_at.lt.${before(INTERRUPTED_MS)})`,
        `and(dm_error.eq."${WAITING.refused}",updated_at.lt.${before(REFUSED_MS)})`,
      ].join(","),
    )
    .order("commented_at")
    .limit(500);
  if (automationId) query = query.eq("automation_id", automationId);
  const { data, error } = await query.returns<WaitingRow[]>();
  if (error || (data ?? []).length > 0) someoneWaiting = true;
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).filter((row) => readyAgain(row.comment_id));
}

/** A fila está sendo atendida agora? Duas rodadas juntas passariam do limite por hora. */
let attendingQueue = false;

/** Atende a fila por ordem de chegada, até onde o limite de cada conta deixa. O resto fica para a próxima rodada. */
async function attendQueue(report: EngineReport, tokens: Map<string, string>, flows: AutomationRow[], automationId?: string) {
  if (attendingQueue) return;
  attendingQueue = true;
  try {
    const byId = new Map(flows.map((flow) => [flow.id, flow]));
    // Desmarca antes de olhar: se alguém entrar na fila durante a consulta, a próxima rodada olha de novo.
    someoneWaiting = false;
    const turn: WaitingRow[] = [];
    for (const accountId of new Set(flows.map((flow) => flow.account_id))) {
      const waiting = (await loadQueue(accountId, automationId)).filter((row) => byId.has(row.automation_id));
      if (waiting.length === 0 || !readyAgain(`fila ${accountId}`, QUEUE_REST_MINUTES)) continue;
      turn.push(...waiting.slice(0, Math.min(MAX_DMS_PER_ACCOUNT_PER_RUN, await privateReplyBudget(accountId))));
    }
    await loadConfigs([...new Set(turn.map((row) => byId.get(row.automation_id)!))]);

    /** Contas que a Meta mandou esperar, ou em que está falhando: ninguém mais delas é atendido nesta rodada. */
    const stopped = new Set<string>();
    const inARow = new Map<string, number>();
    await inParallel(turn, async (row) => {
      const flow = byId.get(row.automation_id)!;
      const accountId = row.account_id;
      if (stopped.has(accountId) || wasRemoved(accountId) || isPaused()) return;
      try {
        const outcome = await attendWaiting(row, flow, await accountToken(tokens, accountId), report);
        tally(report, outcome);
        if (outcome === "deferred") stopped.add(accountId);
        if (outcome === "retry") {
          inARow.set(accountId, (inARow.get(accountId) ?? 0) + 1);
          if (inARow.get(accountId) === FAILURES_IN_A_ROW) {
            stopped.add(accountId);
            countFailure(`fila ${accountId}`);
          }
        } else if (outcome !== "already") {
          inARow.delete(accountId);
          failures.delete(`fila ${accountId}`);
        }
      } catch (err) {
        report.errors.push({ automationId: flow.id, error: `Fila: ${errorMessage(err)}` });
      }
    });
  } finally {
    attendingQueue = false;
  }
}

/** Atende uma pessoa da fila. */
async function attendWaiting(row: WaitingRow, flow: AutomationRow, token: string, report: EngineReport): Promise<Outcome> {
  const comment: InstagramComment = {
    id: row.comment_id,
    text: row.comment_text ?? "",
    timestamp: row.commented_at ?? "",
    username: row.commenter_username,
    fromId: row.commenter_id,
  };
  // De antes de o fluxo ser religado: sai da fila. O portão que ele abriu fica, porque o pedido pode ter chegado.
  if (row.commented_at !== null && new Date(row.commented_at).getTime() < new Date(flow.starts_at).getTime()) {
    await db().from("automation_runs").delete().eq("id", row.id).eq("dm_status", "pending").eq("updated_at", row.updated_at);
    return "already";
  }
  const igUserId = flow.accounts!.ig_user_id;
  return inLane(personLane(igUserId, comment.fromId ?? comment.id), () =>
    processComment({ token, flow, igUserId, comment, keyword: row.keyword ?? "", waiting: row, report }),
  );
}

/** Reserva um comentário para atender agora. Devolve o id do registro, ou null se outra execução já cuidou dele. */
async function claimComment(item: MatchedComment, waiting?: WaitingRow): Promise<string | null> {
  const runs = db().from("automation_runs");
  const { data, error } = await (waiting
    ? // Da fila: só sai se ninguém mexeu nele desde que foi lido.
      runs.update({ dm_error: null }).eq("id", waiting.id).eq("dm_status", "pending").eq("updated_at", waiting.updated_at)
    : runs.upsert(runRow(item), { onConflict: "comment_id", ignoreDuplicates: true })
  ).select("id");
  if (error) throw new Error(`Supabase: ${error.message}`);
  rememberHandled(item.comment.id);
  return (data?.[0]?.id as string | undefined) ?? null;
}

/** A partir de quando um comentário é novo: início do gatilho e última leitura (com folga de 15 min). */
function commentCutoff(flow: AutomationRow): number {
  const startsAt = new Date(flow.starts_at).getTime();
  const lastPolled = flow.last_polled_at ? new Date(flow.last_polled_at).getTime() - OVERLAP_MS : 0;
  return Math.max(startsAt, lastPolled, Date.now() - PRIVATE_REPLY_WINDOW);
}

/** Lê o post: comentários novos, do mais novo para o mais velho. */
async function fetchNewComments(token: string, flow: AutomationRow): Promise<InstagramComment[]> {
  const cutoff = commentCutoff(flow);

  const result: InstagramComment[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { comments, next } = await listComments(token, flow.media_id, after);
    let reachedOld = false;
    for (const comment of comments) {
      if (new Date(comment.timestamp).getTime() < cutoff) {
        reachedOld = true;
        break;
      }
      result.push(comment);
    }
    if (reachedOld || !next) break;
    after = next;
  }
  return result;
}

/** O portão que a pessoa já tem no fluxo. */
async function personGate(automationId: string, personId: string): Promise<PersonGate | null> {
  const { data, error } = await db()
    .from("follow_gates")
    .select("id, status, comment_id")
    .eq("automation_id", automationId)
    .eq("commenter_id", personId)
    .maybeSingle<PersonGate>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data;
}

/** Este comentário ainda tem registro? Ele só é apagado quando sai da fila porque o fluxo foi religado. */
async function isRegistered(commentId: string): Promise<boolean> {
  const { count, error } = await db()
    .from("automation_runs")
    .select("id", { count: "exact", head: true })
    .eq("comment_id", commentId);
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (count ?? 0) > 0;
}

/** A pessoa já recebeu o link deste fluxo? */
async function alreadyReceived(automationId: string, personId: string): Promise<boolean> {
  const { count, error } = await db()
    .from("automation_runs")
    .select("id", { count: "exact", head: true })
    .eq("automation_id", automationId)
    .eq("commenter_id", personId)
    .eq("dm_status", "sent");
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (count ?? 0) > 0;
}

/** Tudo que é só consulta para atender um comentário. */
type Lookups = {
  /** Quantas respostas privadas a conta ainda pode mandar agora. */
  budget: Promise<number>;
  gate?: Promise<PersonGate | null>;
  follows?: Promise<boolean | null>;
  received?: Promise<boolean>;
};

/** Começa todas as consultas de uma vez: cada ida ao banco ou à Meta custa de 0,3 a 1 segundo. */
function startLookups(token: string, flow: AutomationRow, personId: string): Lookups {
  const lookups: Lookups = {
    budget: privateReplyBudget(flow.account_id),
    ...(isGate(flow.template)
      ? { gate: personGate(flow.id, personId), follows: getFollowStatus(token, personId) }
      : { received: alreadyReceived(flow.id, personId) }),
  };
  // Se o comentário já for de outra execução, ninguém espera por elas: um erro aqui não pode derrubar o servidor.
  for (const lookup of Object.values(lookups)) lookup.catch(() => {});
  return lookups;
}

/**
 * O que aconteceu com um comentário (ou uma resposta a story):
 *  - "already": outra execução já cuidou (ou está cuidando) dele;
 *  - "deferred": sem vaga, ou a Meta pediu para esperar; ele fica na fila e ninguém mais deve ser atendido agora;
 *  - "retry": a Meta falhou; ele fica na fila e os outros seguem;
 *  - "refused": a Meta não aceita esta pessoa por enquanto; ele fica na fila e os outros seguem.
 */
export type Outcome = "already" | "sent" | "gated" | "failed" | "duplicate" | "old" | "deferred" | "retry" | "refused";
const staysInQueue = (outcome: Outcome) => outcome === "deferred" || outcome === "retry" || outcome === "refused";

/** Conta no relatório da rodada quem foi atendido. */
function tally(report: EngineReport, outcome: Outcome) {
  if (outcome === "already" || staysInQueue(outcome)) return;
  report.matched++;
  if (outcome === "sent") report.sent++;
  if (outcome === "gated") report.gated++;
  if (outcome === "duplicate") report.duplicates++;
  if (outcome === "failed") report.failed++;
}

type Finish = (fields: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
/** Põe o comentário na fila (para ser atendido depois), com o motivo. */
type Hold = (reason: string) => Promise<void>;

type CommentInput = MatchedComment & { token: string; igUserId: string; report?: EngineReport };

/**
 * Atende um comentário com a palavra-chave, ou uma resposta a story. Com `instant` (aviso na hora), as consultas saem junto com a reserva, para
 * a pessoa esperar menos. `waiting` é o registro dele, quando já estava na fila.
 */
export async function processComment(input: CommentInput & { instant?: boolean; waiting?: WaitingRow }): Promise<Outcome> {
  const { token, flow, comment, keyword } = input;
  // Removida do painel enquanto este esperava a vez.
  if (wasRemoved(flow.account_id)) return "already";
  const lookups = input.instant && comment.fromId ? startLookups(token, flow, comment.fromId) : null;

  const runId = await claimComment({ flow, comment, keyword }, input.waiting);
  if (!runId) return "already";

  const save = (fields: Record<string, unknown>) => db().from("automation_runs").update(fields).eq("id", runId);
  const finish: Finish = async (fields) => {
    const result = await save(fields);
    // O banco só aceita um "enviado" por pessoa em cada fluxo: se ela já tem, este conta como repetido.
    return result.error?.code === "23505" ? save({ ...fields, dm_status: "skipped_duplicate" }) : result;
  };
  const hold: Hold = async (reason) => {
    someoneWaiting = true;
    await save({ dm_error: reason }).eq("dm_status", "pending");
  };
  try {
    const claimed = { ...input, lookups, finish, hold };
    const outcome = await (flow.template === STORY_TEMPLATE ? answerStory(claimed) : answerComment(claimed));
    if (!staysInQueue(outcome)) {
      failures.delete(comment.id);
      linkTried.delete(comment.id);
    }
    return outcome;
  } catch (err) {
    countFailure(comment.id);
    await hold(WAITING.database);
    throw err;
  }
}

/** Falhas passageiras de um comentário, portão ou mensagem seguinte: quantas vezes seguidas e quando foi a última. */
const failures = new Map<string, { times: number; at: number }>();

/** Conta mais uma falha (as do mesmo meio minuto valem por uma) e devolve quantas já foram. */
function countFailure(key: string): number {
  const last = failures.get(key);
  const at = Date.now();
  const times = last && at - last.at < 30_000 ? last.times : (last?.times ?? 0) + 1;
  failures.set(key, { times, at });
  return times;
}

/** Já dá para tentar de novo? A espera dobra a cada falha seguida: 1, 2, 4… até 30 minutos. */
function readyAgain(key: string, maxMinutes = 30): boolean {
  const last = failures.get(key);
  return !last || Date.now() - last.at >= Math.min(maxMinutes, 2 ** (last.times - 1)) * 60_000 - SLACK_MS;
}

/** Depois disso (cerca de 12 horas) é dado como falha, para não ser tentado para sempre. */
const MAX_TRIES = 30;

/** Comentários de fluxo com portão em que a primeira tentativa sem resposta mandava o link, e não o pedido para seguir. */
const linkTried = new Set<string>();

/** Directs comuns que a Meta deixou sem resposta: de quem, e quantas vezes seguidas. */
const unanswered = new Map<string, number>();

function countUnanswered(key: string): number {
  const times = (unanswered.get(key) ?? 0) + 1;
  unanswered.set(key, times);
  return times;
}

/**
 * O envio falhou por um motivo passageiro? Então o comentário vai para a fila. Devolve null quando não é o caso.
 * Não sai em dobro: a Meta aceita uma resposta privada por comentário e recusa a segunda.
 */
async function postpone(err: unknown, commentId: string, hold: Hold): Promise<"deferred" | "retry" | "refused" | null> {
  if (noteRateLimit(err) || tokenRefused(err)) {
    await hold(tokenRefused(err) ? WAITING.access : WAITING.meta);
    return "deferred";
  }
  const refused = refusedForNow(err);
  if ((!refused && !isTemporary(err)) || countFailure(commentId) >= MAX_TRIES) return null;
  await hold(refused ? WAITING.refused : WAITING.failure);
  return refused ? "refused" : "retry";
}

/**
 * Resposta privada a um comentário. A Meta aceita uma só por comentário: se a conexão cair sem resposta, repete na hora.
 * Se a repetida é recusada (`repeated`), é porque uma já tinha chegado, e a pessoa não fica sem nem recebe duas.
 */
async function privateReply(
  token: string,
  igUserId: string,
  commentId: string,
  message: Record<string, unknown>,
  buttons?: string[],
): Promise<{ messageId: string | null; repeated?: boolean }> {
  const send = () => sendPrivateReply(token, igUserId, commentId, message, buttons);
  try {
    return await send();
  } catch (first) {
    if (!noAnswer(first) || timedOut(first)) throw first;
    try {
      return await send();
    } catch (second) {
      if (alreadyReplied(second)) return { messageId: null, repeated: true };
      // Continua sem dar para saber se a primeira chegou: para quem chamou, a Meta não respondeu.
      noteRateLimit(second);
      throw first;
    }
  }
}

/**
 * Direct comum (não é resposta a um comentário): aqui a Meta não recusa a repetida. Se ela não respondeu, não se sabe
 * se a mensagem saiu: tenta mais uma vez na próxima conferência e, se acontecer de novo, para por aí (`unsure`), para a
 * pessoa não receber a mesma mensagem várias vezes.
 */
async function sendAtMostTwice(
  key: string,
  send: () => Promise<{ messageId: string | null }>,
): Promise<{ messageId: string | null; unsure?: boolean }> {
  try {
    const sent = await send();
    unanswered.delete(key);
    return sent;
  } catch (err) {
    if (!noAnswer(err) || neverArrived(err) || countUnanswered(key) < 2) throw err;
    unanswered.delete(key);
    return { messageId: null, unsure: true };
  }
}

type ClaimedComment = CommentInput & { lookups: Lookups | null; finish: Finish; hold: Hold };

/** Responde um comentário já reservado. */
async function answerComment(input: ClaimedComment): Promise<Outcome> {
  const { token, flow, igUserId, comment, lookups, finish, hold } = input;

  // Chegou no limite de respostas por hora: fica na fila, e a leitura atende quando houver vaga.
  if (lookups && (await lookups.budget) <= 0) {
    await hold(WAITING.turn);
    return "deferred";
  }

  // Fora da janela de 7 dias da Meta.
  if (comment.timestamp && Date.now() - new Date(comment.timestamp).getTime() > PRIVATE_REPLY_WINDOW) {
    await finish({ dm_status: "skipped_old", reply_status: "skipped" });
    return "old";
  }

  if (isGate(flow.template)) return processGateComment(input);

  // Um direct por pessoa por gatilho.
  if (comment.fromId && (await (lookups?.received ?? alreadyReceived(flow.id, comment.fromId)))) {
    await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
    await recordContact(flow, comment, false);
    return "duplicate";
  }

  // Direct (resposta privada) com os botões de link.
  const vars = linkVars(flow, comment.username);
  try {
    const dm = await sendLinkPrivateReply(token, igUserId, comment.id, flow, vars);
    await mustSave(() => finish({ dm_status: "sent", dm_message_id: dm.messageId, dm_error: null }));
    await queueFollowup(flow, comment.fromId, comment.username);
  } catch (err) {
    const later = await postpone(err, comment.id, hold);
    if (later) return later;
    if (alreadyReplied(err)) {
      // Já tinha saído numa tentativa anterior (interrompida antes de registrar): conta como enviado.
      await finish({ dm_status: "sent", dm_error: null, reply_status: "skipped" });
      await queueFollowup(flow, comment.fromId, comment.username);
      await recordContact(flow, comment, true);
      return "duplicate";
    }
    await finish({ dm_status: "failed", dm_error: errorMessage(err), reply_status: "skipped" });
    await recordContact(flow, comment, false);
    return "failed";
  }

  await replyInPublic(input, vars);
  await recordContact(flow, comment, true);
  return "sent";
}

/** Resposta pública no comentário (só depois que o direct saiu). */
async function replyInPublic({ token, flow, comment, finish }: ClaimedComment, vars: ReturnType<typeof linkVars>) {
  if (!flow.public_reply_text) {
    await finish({ reply_status: "skipped" });
    return;
  }
  try {
    const reply = await replyToComment(token, comment.id, renderTemplate(flow.public_reply_text, vars));
    await finish({ reply_status: "sent", reply_id: reply.id, reply_error: null });
  } catch (err) {
    await finish({ reply_status: "failed", reply_error: errorMessage(err) });
  }
}

async function recordContact(flow: AutomationRow, comment: InstagramComment, dmSent: boolean) {
  if (!comment.fromId) return;
  await db().rpc("record_contact", {
    p_account_id: flow.account_id,
    p_ig_scoped_id: comment.fromId,
    p_username: comment.username,
    p_automation_id: flow.id,
    p_comment_text: comment.text,
    p_dm_sent: dmSent,
  });
}

/**
 * Registro de uma mensagem que já saiu: se ele se perder, a pessoa recebe de novo ou fica sem o link. Tenta 3 vezes e
 * devolve se conseguiu.
 */
async function mustSave(write: () => PromiseLike<{ error: { message: string } | null }>): Promise<boolean> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { error } = await write();
    if (!error) return true;
    console.error(`[gatilhos] o banco não registrou um envio (tentativa ${attempt}):`, error.message);
    await new Promise((resolve) => setTimeout(resolve, attempt * 500));
  }
  return false;
}

/** Comentário num gatilho com portão: segue → link; não segue → pedido para seguir e abre o portão. */
async function processGateComment(input: ClaimedComment): Promise<Outcome> {
  const { token, flow, igUserId, comment, finish, hold, lookups } = input;
  if (!comment.fromId) {
    await finish({ dm_status: "failed", dm_error: "Comentário sem o ID de quem comentou.", reply_status: "skipped" });
    return "failed";
  }

  const gate = await (lookups?.gate ?? personGate(flow.id, comment.fromId));
  /** Aberto por este mesmo comentário: uma tentativa anterior dele ficou pela metade, já com o pedido a caminho. */
  const own = gate?.comment_id === comment.id;

  if (gate?.status === "delivered") {
    await finish({ dm_status: own ? "sent" : "skipped_duplicate", reply_status: "skipped" });
    await recordContact(flow, comment, own);
    return "duplicate";
  }

  const vars = linkVars(flow, comment.username);
  let follows: boolean | null;
  try {
    follows = await (lookups?.follows ?? getFollowStatus(token, comment.fromId));
  } catch (err) {
    const later = await postpone(err, comment.id, hold);
    if (later) return later;
    // Quem nunca mandou mensagem para a conta ainda não deu consentimento: a Meta não deixa ler o perfil
    // (erro #230). Nesse caso vai o pedido com o botão "Já segui"; quando a pessoa toca, abre a conversa
    // e o portão consegue conferir se ela segue. Com qualquer outro erro também: melhor pedir do que não responder.
    if (!/\(#230\)|consent/i.test(errorMessage(err))) console.error("[gatilhos] conferir se segue:", errorMessage(err));
    follows = false;
  }

  // Já pediu para ela seguir, por outro comentário, e ela ainda não segue: não manda outro pedido (nada de spam).
  // Vale pedir de novo se aquele pedido venceu (7 dias), ou se saiu da fila sem se saber se chegou (fluxo religado).
  if (gate && !own && gate.status !== "expired" && !follows && (await isRegistered(gate.comment_id))) {
    await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
    await recordContact(flow, comment, false);
    return "duplicate";
  }

  let messageId: string | null = null;
  // O portão abre junto com o pedido, e não depois: se o servidor cair ou a Meta não responder no meio, fica registrado
  // que o que saiu foi o pedido, e não o link.
  let opening: Promise<boolean> | true = follows || own ? true : openGate(flow, comment);
  try {
    const sent = follows
      ? await sendLinkPrivateReply(token, igUserId, comment.id, flow, vars)
      : await sendFollowRequest(token, igUserId, comment.id, renderTemplate(flow.gate_text ?? flow.dm_text, vars));
    messageId = sent.messageId;
    // Uma mensagem já tinha chegado, e a tentativa anterior era o pedido: pode ter sido ele, e não o link de agora.
    if (own && sent.repeated) follows = false;
  } catch (err) {
    await opening;
    const replied = alreadyReplied(err);
    const later = await postpone(err, comment.id, hold);
    // O pedido não saiu: fecha o portão, para um novo comentário dela poder receber o pedido. Só fica aberto se ainda
    // vai haver outra tentativa e ele pode ter saído, porque a Meta não respondeu agora ou da outra vez.
    const maybeSent = own || isTemporary(err);
    if (!follows && !replied && !(later && maybeSent)) await closeGate(flow, comment);
    if (follows && !own && isTemporary(err)) linkTried.add(comment.id);
    if (later) return later;
    if (!replied) {
      await finish({ dm_status: "failed", dm_error: errorMessage(err), reply_status: "skipped" });
      await recordContact(flow, comment, false);
      return "failed";
    }
    // Já tinha saído numa tentativa anterior. Se não dá para saber que era o link, vale como se fosse o pedido: o
    // portão fica aberto, e o link vai quando ela tocar no botão.
    if (follows && !linkTried.has(comment.id)) {
      follows = false;
      if (!own) opening = openGate(flow, comment);
    }
  }

  if (follows) {
    const now = new Date().toISOString();
    await saveGate(flow, comment, { status: "delivered", delivered_at: now, delivered_message_id: messageId, last_checked_at: now });
    await queueFollowup(flow, comment.fromId, comment.username);
  } else if (!(await opening)) {
    // Sem o portão, o toque dela não seria reconhecido: tenta de novo quando o banco voltar.
    countFailure(comment.id);
    await hold(WAITING.database);
    return "retry";
  }
  await mustSave(() => finish({ dm_status: follows ? "sent" : "gated", dm_message_id: messageId, dm_error: null }));

  await replyInPublic(input, vars);
  await recordContact(flow, comment, Boolean(follows));
  return follows ? "sent" : "gated";
}

type PersonGate = { id: string; status: string; comment_id: string };

const saveGate = (flow: AutomationRow, comment: InstagramComment, fields: Record<string, unknown>) =>
  mustSave(() =>
    db()
      .from("follow_gates")
      .upsert(
        {
          automation_id: flow.id,
          account_id: flow.account_id,
          commenter_id: comment.fromId,
          commenter_username: comment.username,
          comment_id: comment.id,
          ...fields,
        },
        { onConflict: "automation_id,commenter_id" },
      ),
  );

/** Abre o portão da pessoa. Se ela já teve um, que venceu, começa de novo. */
function openGate(flow: AutomationRow, comment: InstagramComment): Promise<boolean> {
  const now = new Date().toISOString();
  return saveGate(flow, comment, {
    status: "waiting_reply",
    created_at: now,
    last_checked_at: now,
    last_user_message_id: null,
    last_user_message_at: null,
    nudged_message_id: null,
    last_error: null,
  });
}

/** O pedido não saiu: apaga o portão que este comentário tinha aberto. */
async function closeGate(flow: AutomationRow, comment: InstagramComment) {
  await db()
    .from("follow_gates")
    .delete()
    .eq("automation_id", flow.id)
    .eq("comment_id", comment.id)
    .eq("status", "waiting_reply")
    .is("last_user_message_id", null);
}

/** Pedido para seguir, com o botão "Já segui". Se a Meta não aceitar botão na resposta privada, vai só o texto. */
async function sendFollowRequest(token: string, igUserId: string, commentId: string, text: string) {
  try {
    return await privateReply(token, igUserId, commentId, { text }, [GATE_BUTTON]);
  } catch (err) {
    if (!messageRefused(err)) throw err;
    return privateReply(token, igUserId, commentId, { text: text + GATE_BUTTON_FALLBACK });
  }
}

export type GateRow = {
  id: string;
  automation_id: string;
  account_id: string;
  comment_id: string;
  commenter_id: string;
  commenter_username: string | null;
  status: string;
  last_user_message_id: string | null;
  last_user_message_at: string | null;
  nudged_message_id: string | null;
  checks: number;
  last_checked_at?: string | null;
  created_at: string;
  automations: (FollowupConfig & { dm_text: string; nudge_text: string | null; link_url: string | null; active: boolean }) | null;
};

/** As colunas de GateRow, menos os textos do fluxo. */
export const GATE_COLUMNS =
  "id, automation_id, account_id, comment_id, commenter_id, commenter_username, status, last_user_message_id, last_user_message_at, nudged_message_id, checks, last_checked_at, created_at";
/** Os textos do fluxo que o portão usa. */
export const GATE_TEXT_COLUMNS = "dm_text, nudge_text, link_url, buttons, followup_text, followup_buttons, followup_label, active";

/** Portões, mensagens seguintes e comentários na fila há mais de 7 dias são encerrados (rotina de hora em hora). */
export async function expireOldWaits() {
  const cutoff = new Date(Date.now() - GATE_TTL).toISOString();
  await db().from("automation_runs").update({ dm_status: "skipped_old", dm_error: null, reply_status: "skipped" }).eq("dm_status", "pending").lt("created_at", cutoff);
  await db().from("follow_gates").update({ status: "expired" }).in("status", ["waiting_reply", "waiting_follow"]).lt("created_at", cutoff);
  await db().from("followups").update({ status: "expired" }).eq("status", "waiting_reply").lt("created_at", cutoff);
}

/**
 * Portões abertos: vê quem tocou em "Já segui" nas conversas recentes e, dentro das 24h da Meta, confere se já segue.
 * Segue → manda o link. Não segue → um lembrete. Com `cache` null, não lê o direct: só reconfere quem tocou há pouco.
 */
async function runFollowGates(
  report: EngineReport,
  tokens: Map<string, string>,
  accounts: WatchedAccount[],
  cache: DirectCache | null,
  automationId?: string,
) {
  const now = Date.now();

  // Contas com gente no portão (sem baixar a lista de pessoas): sem ninguém, não precisa ler o direct.
  let withGates: string[] | null = null;
  if (cache && !automationId) {
    const { data, error } = await db().rpc("open_gate_accounts");
    if (error) throw new Error(`Supabase: ${error.message}`);
    withGates = ((data ?? []) as unknown[]).map(String);
  }

  // Textos do fluxo, carregados uma vez por fluxo e só quando alguém do portão vai receber mensagem.
  const configs = new Map<string, Promise<GateRow["automations"]>>();
  const gateConfig = (id: string) => {
    if (!configs.has(id)) {
      configs.set(
        id,
        (async () => {
          const { data: row, error: configError } = await db()
            .from("automations")
            .select(GATE_TEXT_COLUMNS)
            .eq("id", id)
            .single<NonNullable<GateRow["automations"]>>();
          if (configError) throw new Error(`Supabase: ${configError.message}`);
          return row;
        })(),
      );
    }
    return configs.get(id)!;
  };

  for (const account of accounts) {
    const accountId = account.id;
    if ((withGates && !withGates.includes(accountId)) || wasRemoved(accountId)) continue;

    // Se a leitura do direct desta conta falhar, quem tocou há pouco ainda é conferido, e as outras contas seguem.
    let conversations: ConversationSummary[] = [];
    if (cache) {
      try {
        conversations = await recentDirect(cache, await accountToken(tokens, accountId), account.ig_user_id, accountId);
      } catch (err) {
        report.errors.push({ automationId: `conta ${accountId}`, error: `Direct: ${errorMessage(err)}` });
      }
    }
    // Último "Já segui" de cada pessoa. Qualquer outra mensagem dela é ignorada pelo portão.
    const lastFromPerson = new Map<string, { id: string; createdTime: string }>();
    for (const conversation of conversations) {
      for (const message of conversation.messages) {
        if (!message.fromId || message.fromId === account.ig_user_id) continue;
        if (!isGateTap(message.text)) continue;
        if (!lastFromPerson.has(message.fromId)) lastFromPerson.set(message.fromId, message);
      }
    }

    // Só as pessoas com o que fazer: tocaram em "Já segui" agora, ou tocaram há pouco e ainda estão sendo
    // conferidas (ou ninguém conseguiu conferir). Quem está parado no portão nem sai do banco.
    const tappers = [...lastFromPerson.keys()].filter((id) => /^[0-9]+$/.test(id));
    const since = (ms: number) => new Date(now - ms).toISOString();
    let query = db()
      .from("follow_gates")
      .select(`${GATE_COLUMNS}, automations!inner(active)`)
      .eq("account_id", accountId)
      .in("status", ["waiting_reply", "waiting_follow"])
      .eq("automations.active", true)
      .or(
        [
          `last_user_message_at.gt.${since(GATE_CHECK_AFTER_TAP_MS)}`,
          `and(last_checked_at.is.null,last_user_message_at.gt.${since(MESSAGING_WINDOW)})`,
          ...(tappers.length > 0 ? [`commenter_id.in.(${tappers.join(",")})`] : []),
        ].join(","),
      );
    if (automationId) query = query.eq("automation_id", automationId);
    const { data: gates, error } = await query.returns<GateRow[]>();
    if (error) throw new Error(`Supabase: ${error.message}`);

    await inParallel(gates ?? [], async (gate) => {
      // Só mexe em quem tem o que fazer: um "Já segui" novo, ou um recente ainda sendo conferido.
      // Quem está parado não gera nenhuma operação no banco (com centenas de pessoas no portão, isso pesava).
      const tap = lastFromPerson.get(gate.commenter_id);
      const hasNewTap = Boolean(tap && isNewTap(gate, tap));
      if (tap && hasNewTap) foundWithoutNotice(account.ig_user_id, "message", new Date(tap.createdTime).getTime());
      if (!hasNewTap && !(worthChecking(gate) && readyAgain(`portão ${gate.id}`))) return;
      // Cada conferência de "segue?" é um pedido à Meta, e ela limita os pedidos por hora: nos 2 primeiros
      // minutos depois do toque confere a cada leitura do direct; depois, a cada 2 min.
      const sinceTap = now - new Date(gate.last_user_message_at ?? 0).getTime();
      const sinceCheck = now - new Date(gate.last_checked_at ?? 0).getTime();
      if (!hasNewTap && sinceCheck < (sinceTap <= GATE_QUICK_CHECK_MS ? 4_000 : GATE_SLOW_CHECK_INTERVAL)) return;
      // O aviso na hora já está cuidando desta pessoa.
      const lane = personLane(account.ig_user_id, gate.commenter_id);
      if (laneBusy(lane)) return;

      const token = await accountToken(tokens, accountId);
      await inLane(lane, () =>
        attendGate({ gate, igUserId: account.ig_user_id, token, tap, texts: () => gateConfig(gate.automation_id), report }),
      );
    });
  }
}

/** Um "Já segui" da pessoa: o ID da mensagem e quando ela mandou. */
export type GateTap = { id: string; createdTime: string };

/**
 * O toque é novidade para este portão? Precisa vir depois do último que já vimos e não ser de antes do pedido
 * (com 1 min de folga). Compara a hora, e não só o ID: a mesma mensagem pode chegar pelo aviso e pela leitura (que só
 * traz os segundos), e um aviso atrasado pode chegar depois de um mais novo.
 */
function isNewTap(gate: Pick<GateRow, "created_at" | "last_user_message_id" | "last_user_message_at">, tap: GateTap): boolean {
  const at = new Date(tap.createdTime).getTime();
  const lastAt = gate.last_user_message_at ? new Date(gate.last_user_message_at).getTime() : 0;
  return tap.id !== gate.last_user_message_id && at > lastAt + 1_000 && at >= new Date(gate.created_at).getTime() - 60_000;
}

/**
 * Ainda vale conferir quem tocou em "Já segui"? Por 15 min depois do toque. Se a conferência dele ainda não deu certo
 * (last_checked_at vazio: a Meta tinha pedido para esperar, ou falhou), enquanto a conversa estiver aberta. Toque sem o
 * ID da mensagem já foi atendido sem certeza de que o link chegou: só um toque novo vale.
 */
function worthChecking(gate: Pick<GateRow, "last_user_message_id" | "last_user_message_at" | "last_checked_at">): boolean {
  if (!gate.last_user_message_id || !gate.last_user_message_at) return false;
  const age = Date.now() - new Date(gate.last_user_message_at).getTime();
  return age <= (gate.last_checked_at ? GATE_CHECK_AFTER_TAP_MS : MESSAGING_WINDOW);
}

/**
 * Cuida de uma pessoa do portão: confere se ela já segue e manda o link. Se tocou e ainda não segue, manda o
 * lembrete (um só). Devolve o que aconteceu:
 *  - "delivered": o link saiu;
 *  - "waiting": ela tocou há pouco e ainda não segue (ou não deu para saber): vale conferir de novo daqui a pouco;
 *  - "busy": outro servidor está cuidando dela agora;
 *  - "none": não há o que fazer.
 */
export async function attendGate(input: {
  gate: GateRow;
  igUserId: string;
  token: string;
  tap: GateTap | undefined;
  /** Textos do fluxo (só são pedidos depois de travar a pessoa). */
  texts: () => Promise<GateRow["automations"]>;
  /** Resposta de "ela segue a conta?" que já foi pedida, para sair junto com a trava. */
  follows?: Promise<boolean | null>;
  report: EngineReport;
}): Promise<"delivered" | "waiting" | "busy" | "none"> {
  const { gate, igUserId, token, tap, report } = input;
  if (wasRemoved(gate.account_id)) return "none";

  // Trava a pessoa enquanto cuida dela: duas rodadas ao mesmo tempo nunca mandam a mesma mensagem.
  const fresh = await claimGate(gate.id);
  if (!fresh) return "busy";
  const save = (fields: Record<string, unknown>) =>
    db().from("follow_gates").update({ locked_until: null, ...fields }).eq("id", gate.id);
  // Relê depois de travar: outra rodada pode ter acabado de mandar o lembrete ou o link.
  if (fresh.status !== "waiting_reply" && fresh.status !== "waiting_follow") {
    await save({});
    return "none";
  }
  Object.assign(gate, fresh);
  // O toque novo entra no registro mesmo se a conferência falhar: a próxima rodada continua dele.
  let tapped = {};
  if (tap && isNewTap(gate, tap)) {
    tapped = { last_user_message_id: tap.id, last_user_message_at: new Date(tap.createdTime).toISOString(), last_checked_at: null };
    Object.assign(gate, tapped);
    lastTapAt = Date.now();
  }
  // A Meta pediu para esperar: nenhuma conferência nem envio até lá. O toque já registrado é atendido quando ela liberar.
  if (isPaused()) {
    await save(tapped);
    return "none";
  }

  let sending = false;
  try {
    const texts = await input.texts();
    if (!texts?.active) {
      await save({});
      return "none";
    }
    if (!worthChecking(gate)) {
      await save(tapped);
      return "none";
    }

    const follows = await (input.follows ?? getFollowStatus(token, gate.commenter_id));
    failures.delete(`portão ${gate.id}`);
    const checked = { ...tapped, checks: gate.checks + 1, last_checked_at: new Date().toISOString() };
    const vars = linkVars(texts, gate.commenter_username);

    if (follows) {
      sending = true;
      const sent = await sendAtMostTwice(gate.id, () => deliverLink(token, igUserId, gate.commenter_id, texts, vars));
      if (sent.unsure) {
        // Pode não ter chegado: o portão continua aberto, e o link só sai de novo se ela tocar de novo.
        const problem = "A Meta não respondeu ao envio do link. Se a pessoa não recebeu, é só ela tocar de novo no botão.";
        await mustSave(() => save({ ...checked, last_user_message_id: null, last_error: problem }));
        return "none";
      }
      report.gateDelivered++;
      // Registra o link na mesma hora (se o servidor desligar agora, ele não sai de novo). A mensagem seguinte vai
      // junto: a conversa está aberta, porque ela tocou no botão.
      const [followupError] = await Promise.all([
        sendFollowupAfterLink({
          token,
          igUserId,
          flow: { ...texts, id: gate.automation_id, account_id: gate.account_id },
          personId: gate.commenter_id,
          username: gate.commenter_username,
          repliedAt: gate.last_user_message_at!,
          report,
        }),
        mustSave(() =>
          save({
            ...checked,
            status: "delivered",
            delivered_at: new Date().toISOString(),
            delivered_message_id: sent.messageId,
            last_error: null,
          }),
        ),
      ]);
      if (followupError) await save({ last_error: followupError });
      // O comentário que abriu o portão passa a contar como direct enviado.
      await db()
        .from("automation_runs")
        .update({ dm_status: "sent", dm_message_id: sent.messageId, dm_error: null })
        .eq("automation_id", gate.automation_id)
        .eq("comment_id", gate.comment_id);
      await db().rpc("record_contact", {
        p_account_id: gate.account_id,
        p_ig_scoped_id: gate.commenter_id,
        p_username: gate.commenter_username,
        p_automation_id: gate.automation_id,
        p_comment_text: null,
        p_dm_sent: true,
      });
      return "delivered";
    }

    // Um lembrete só por pessoa: se tocar de novo sem seguir, não recebe outro (evita bloqueio por spam).
    // Espera alguns segundos antes do lembrete: a Meta às vezes demora para registrar o "seguir".
    let nudged = {};
    const sinceTap = Date.now() - new Date(gate.last_user_message_at!).getTime();
    if (texts.nudge_text && !gate.nudged_message_id && sinceTap > NUDGE_GRACE_MS) {
      const nudge = renderTemplate(texts.nudge_text, vars);
      sending = true;
      await sendAtMostTwice(`lembrete ${gate.id}`, () =>
        sendMessage(token, igUserId, gate.commenter_id, nudge, { buttons: [GATE_BUTTON] }),
      );
      nudged = { nudged_message_id: gate.last_user_message_id };
      report.gateNudged++;
    }
    await mustSave(() => save({ ...checked, ...nudged, status: "waiting_follow" }));
    return "waiting";
  } catch (err) {
    const paused = noteRateLimit(err) || tokenRefused(err);
    // Falha passageira: o toque continua valendo até alguém conseguir conferir. Outra falha conta como conferência,
    // para não ser tentada o dia inteiro.
    const again = countFailure(`portão ${gate.id}`) < MAX_TRIES && (paused || isTemporary(err));
    await save({ ...tapped, last_checked_at: again ? null : new Date().toISOString(), last_error: errorMessage(err) });
    report.errors.push({ automationId: gate.automation_id, error: `Portão @${gate.commenter_username}: ${errorMessage(err)}` });
    // Só a conferência falhou (nenhuma mensagem no meio do caminho): dá para conferir de novo logo.
    return sending || paused ? "none" : "waiting";
  }
}

type FollowupConfig = {
  link_url: string | null;
  buttons: { label: string; url: string }[] | null;
  followup_text: string | null;
  followup_buttons: { label: string; url: string }[] | null;
  followup_label: string | null;
};

/** Botões de link do fluxo (o link antigo vira "Abrir o link"). */
function linkButtons(a: Pick<FollowupConfig, "buttons" | "link_url">): LinkButton[] {
  const list = (a.buttons ?? []).filter((b) => b?.url).map((b) => ({ title: b.label || "Abrir o link", url: b.url }));
  if (list.length === 0 && a.link_url) list.push({ title: "Abrir o link", url: a.link_url });
  return list.slice(0, 3);
}

function linkVars(a: Pick<FollowupConfig, "buttons" | "link_url">, username: string | null) {
  return { username, link: linkButtons(a)[0]?.url ?? null };
}

/** Texto com os links escritos, para quando a Meta não aceita o cartão com botões. */
function withLinksAsText(text: string, links: LinkButton[], firstAlreadyInText: boolean) {
  const rest = firstAlreadyInText ? links.slice(1) : links;
  return [text, ...rest.map((l) => `${l.title}: ${l.url}`)].filter(Boolean).join("\n");
}

const FOLLOWUP_DEFAULT_LABEL = "Quero mais ✨";

/**
 * Link pela resposta privada (1º direct): tenta o cartão com os botões; se a Meta recusar, texto com os links.
 * Se tiver mensagem seguinte, vai junto a resposta rápida que a chama.
 */
async function sendLinkPrivateReply(
  token: string,
  igUserId: string,
  commentId: string,
  a: FollowupConfig & { dm_text: string },
  vars: { username: string | null; link: string | null },
) {
  const links = linkButtons(a);
  const quick = a.followup_text ? [a.followup_label || FOLLOWUP_DEFAULT_LABEL] : undefined;
  const full = renderTemplate(a.dm_text, vars);
  if (links.length > 0) {
    try {
      const text = renderTemplate(a.dm_text, { ...vars, link: "" }) || "Aqui está 👇";
      return await privateReply(token, igUserId, commentId, buttonTemplate(text, links), quick);
    } catch (err) {
      if (!messageRefused(err)) throw err;
      // segue para texto
    }
  }
  const text = withLinksAsText(full, links, /\{\{\s*link\s*\}\}/i.test(a.dm_text));
  try {
    return await privateReply(token, igUserId, commentId, { text }, quick);
  } catch (err) {
    if (!quick || !messageRefused(err)) throw err;
    return privateReply(token, igUserId, commentId, { text });
  }
}

/** Link por direct comum (janela aberta): cartão com os botões e, se a Meta não aceitar, texto com os links. */
async function deliverLink(
  token: string,
  igUserId: string,
  recipientId: string,
  a: FollowupConfig & { dm_text: string },
  vars: { username: string | null; link: string | null },
) {
  const links = linkButtons(a);
  if (links.length > 0) {
    try {
      const text = renderTemplate(a.dm_text, { ...vars, link: "" }) || "Aqui está o seu link 👇";
      return await sendMessage(token, igUserId, recipientId, text, { links });
    } catch (err) {
      if (!messageRefused(err)) throw err;
      // segue para o texto simples
    }
  }
  return sendMessage(token, igUserId, recipientId, withLinksAsText(renderTemplate(a.dm_text, vars), links, /\{\{\s*link\s*\}\}/i.test(a.dm_text)));
}

/** A mensagem seguinte (ex.: "Quer uma análise?" + botão do WhatsApp). */
async function sendFollowup(
  token: string,
  igUserId: string,
  recipientId: string,
  a: FollowupConfig,
  vars: { username: string | null; link: string | null },
) {
  const links = (a.followup_buttons ?? []).filter((b) => b?.url).map((b) => ({ title: b.label || "Abrir", url: b.url })).slice(0, 3);
  const text = renderTemplate(a.followup_text ?? "", vars);
  if (links.length > 0) {
    try {
      return await sendMessage(token, igUserId, recipientId, text, { links });
    } catch (err) {
      if (!messageRefused(err)) throw err;
      return sendMessage(token, igUserId, recipientId, withLinksAsText(text, links, false));
    }
  }
  return sendMessage(token, igUserId, recipientId, text);
}

/** Link saiu pelo 1º direct: a mensagem seguinte espera a pessoa tocar na resposta rápida (ou responder). */
async function queueFollowup(
  flow: { id: string; account_id: string; followup_text: string | null },
  personId: string | null,
  username: string | null,
  /** Quando ela mandou a última mensagem, se a conversa já está aberta. */
  repliedAt?: string,
) {
  if (!flow.followup_text || !personId) return;
  await db()
    .from("followups")
    .upsert(
      {
        automation_id: flow.id,
        account_id: flow.account_id,
        commenter_id: personId,
        commenter_username: username,
        status: "waiting_reply",
        ...(repliedAt ? { created_at: repliedAt } : {}),
      },
      { onConflict: "automation_id,commenter_id", ignoreDuplicates: true },
    );
}

/**
 * Mensagem seguinte logo depois do link (a conversa já está aberta). Devolve o erro em vez de parar tudo: o link já
 * saiu, e um erro aqui não pode fazer o link sair de novo. Se a falha é passageira, ela fica na fila.
 */
async function sendFollowupAfterLink(input: {
  token: string;
  igUserId: string;
  flow: FollowupConfig & { id: string; account_id: string };
  personId: string;
  username: string | null;
  /** Quando ela tocou no botão ou respondeu o story. */
  repliedAt: string;
  report: EngineReport;
}): Promise<string | null> {
  const { token, igUserId, flow, personId, username, repliedAt, report } = input;
  if (!flow.followup_text) return null;
  try {
    await sendFollowup(token, igUserId, personId, flow, linkVars(flow, username));
    report.followups++;
    return null;
  } catch (err) {
    if (noteRateLimit(err) || isTemporary(err)) await queueFollowup(flow, personId, username, repliedAt);
    const message = `Mensagem seguinte: ${errorMessage(err)}`;
    report.errors.push({ automationId: flow.id, error: message });
    return message;
  }
}

export type FollowupRow = {
  id: string;
  automation_id: string;
  account_id: string;
  commenter_id: string;
  commenter_username: string | null;
  created_at: string;
  automations: (FollowupConfig & { active: boolean }) | null;
  accounts: { ig_user_id: string; status: string } | null;
};

/** As colunas de FollowupRow, menos a conta. */
export const FOLLOWUP_COLUMNS =
  "id, automation_id, account_id, commenter_id, commenter_username, created_at, automations(link_url, buttons, followup_text, followup_buttons, followup_label, active)";

/** Mensagens seguintes pendentes: quando a pessoa toca/responde no direct, manda a mensagem seguinte. */
async function runFollowups(
  report: EngineReport,
  tokens: Map<string, string>,
  cache: DirectCache,
  automationId?: string,
) {
  let query = db()
    .from("followups")
    .select(`${FOLLOWUP_COLUMNS}, accounts(ig_user_id, status)`)
    .eq("status", "waiting_reply");
  if (automationId) query = query.eq("automation_id", automationId);
  const { data, error } = await query.returns<FollowupRow[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);

  const byAccount = new Map<string, FollowupRow[]>();
  for (const f of data ?? []) {
    if (!f.accounts || f.accounts.status === "expired" || !f.automations?.active || !f.automations.followup_text) continue;
    byAccount.set(f.account_id, [...(byAccount.get(f.account_id) ?? []), f]);
  }

  for (const [accountId, items] of byAccount) {
    if (wasRemoved(accountId)) continue;
    const account = items[0].accounts!;
    const token = await accountToken(tokens, accountId);
    // Se a leitura do direct desta conta falhar, as outras contas seguem normalmente.
    let conversations: ConversationSummary[];
    try {
      conversations = await recentDirect(cache, token, account.ig_user_id, accountId);
    } catch (err) {
      report.errors.push({ automationId: `conta ${accountId}`, error: `Direct: ${errorMessage(err)}` });
      continue;
    }
    const lastFromPerson = new Map<string, number>();
    for (const conversation of conversations) {
      for (const message of conversation.messages) {
        if (!message.fromId || message.fromId === account.ig_user_id) continue;
        const at = new Date(message.createdTime).getTime();
        if (at > (lastFromPerson.get(message.fromId) ?? 0)) lastFromPerson.set(message.fromId, at);
      }
    }
    await inParallel(items, async (row) => {
      // O aviso na hora já está cuidando desta pessoa.
      const lane = personLane(account.ig_user_id, row.commenter_id);
      if (laneBusy(lane) || !readyAgain(`seguinte ${row.id}`)) return;
      const repliedAt = lastFromPerson.get(row.commenter_id) ?? 0;
      await inLane(lane, () => attendFollowup({ row, igUserId: account.ig_user_id, token, repliedAt, report }));
    });
  }
}

/** Manda a mensagem seguinte para quem tocou ou respondeu depois do link. Devolve se mandou. */
export async function attendFollowup(input: {
  row: FollowupRow;
  igUserId: string;
  token: string;
  /** Quando a pessoa mandou a última mensagem (0 se ainda não mandou). */
  repliedAt: number;
  report: EngineReport;
}): Promise<boolean> {
  const { row, igUserId, token, repliedAt, report } = input;
  const now = Date.now();
  // Só depois que ela tocou/respondeu (a Meta abre a conversa) e dentro de 24h.
  if (repliedAt < new Date(row.created_at).getTime() - 60_000 || now - repliedAt > MESSAGING_WINDOW) return false;
  if (isPaused() || wasRemoved(row.account_id) || !row.automations?.active || !row.automations.followup_text) return false;

  const { data: claimed } = await db()
    .from("followups")
    .update({ locked_until: new Date(now + PERSON_LOCK_MS).toISOString() })
    .eq("id", row.id)
    .eq("status", "waiting_reply")
    .or(`locked_until.is.null,locked_until.lt.${new Date(now).toISOString()}`)
    .select("id");
  if (!claimed?.length) return false;
  const save = (fields: Record<string, unknown>) => db().from("followups").update({ locked_until: null, ...fields }).eq("id", row.id);
  try {
    const flow = row.automations;
    await sendAtMostTwice(row.id, () => sendFollowup(token, igUserId, row.commenter_id, flow, linkVars(flow, row.commenter_username)));
    await mustSave(() => save({ status: "sent", sent_at: new Date().toISOString(), last_error: null }));
    failures.delete(`seguinte ${row.id}`);
    report.followups++;
    return true;
  } catch (err) {
    // Recusada de vez (ex.: a pessoa bloqueou a conta): encerra, para não insistir a cada leitura do direct.
    const passing = noteRateLimit(err) || tokenRefused(err) || refusedForNow(err) || isTemporary(err);
    const again = countFailure(`seguinte ${row.id}`) < MAX_TRIES && passing;
    await save({ last_error: errorMessage(err), ...(again ? {} : { status: "expired" }) });
    report.errors.push({ automationId: row.automation_id, error: `Mensagem seguinte @${row.commenter_username}: ${errorMessage(err)}` });
    return false;
  }
}

type FreshGate = Pick<GateRow, "status" | "last_user_message_id" | "last_user_message_at" | "nudged_message_id" | "checks" | "last_checked_at">;

/** Trava a pessoa e devolve o estado atual dela (ou null se outra rodada já está cuidando). */
async function claimGate(gateId: string): Promise<FreshGate | null> {
  const now = new Date();
  const { data, error } = await db()
    .from("follow_gates")
    .update({ locked_until: new Date(now.getTime() + PERSON_LOCK_MS).toISOString() })
    .eq("id", gateId)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("status, last_user_message_id, last_user_message_at, nudged_message_id, checks, last_checked_at")
    .returns<FreshGate[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data?.[0] ?? null;
}

/** Quantas respostas privadas a conta ainda pode mandar (janela móvel de 1 hora). */
async function privateReplyBudget(accountId: string): Promise<number> {
  const { count, error } = await db()
    .from("automation_runs")
    .select("id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .in("dm_status", ["sent", "gated", "failed"])
    .gt("updated_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if (error) throw new Error(`Supabase: ${error.message}`);
  return Math.max(0, MAX_PRIVATE_REPLIES_PER_HOUR - (count ?? 0));
}

/**
 * Resposta a story: quem responde um story da conta (com a palavra-chave, ou qualquer resposta quando o fluxo
 * não tem palavra) recebe o link no direct. A resposta chega como mensagem na conversa, então a janela de 24 h
 * está aberta. Um link por pessoa por fluxo.
 */
async function runStoryReplies(
  report: EngineReport,
  tokens: Map<string, string>,
  automations: AutomationRow[],
  cache: DirectCache,
) {
  const byAccount = new Map<string, AutomationRow[]>();
  for (const a of automations) {
    if (!a.accounts || a.accounts.status === "expired") continue;
    byAccount.set(a.account_id, [...(byAccount.get(a.account_id) ?? []), a]);
  }

  for (const [accountId, flows] of byAccount) {
    if (wasRemoved(accountId)) continue;
    const account = flows[0].accounts!;
    const token = await accountToken(tokens, accountId);
    await loadConfigs(flows);
    report.automations += flows.length;

    // Se a leitura do direct desta conta falhar, as outras contas seguem normalmente.
    let conversations: ConversationSummary[];
    try {
      conversations = await recentDirect(cache, token, account.ig_user_id, accountId);
    } catch (err) {
      report.errors.push({ automationId: `conta ${accountId}`, error: `Direct: ${errorMessage(err)}` });
      continue;
    }
    await inParallel(conversations, async (conversation) => {
      for (const message of conversation.messages) {
        const personId = message.fromId;
        if (!message.storyReply || !personId || personId === account.ig_user_id) continue;
        await inLane(personLane(account.ig_user_id, personId), () =>
          attendStoryReply({ message: { ...message, fromId: personId }, flows, igUserId: account.ig_user_id, token, report }),
        );
      }
    });
  }
}

/** Uma resposta a story que chegou no direct. */
export type StoryReply = { id: string; createdTime: string; fromId: string; fromUsername: string | null; text: string | null };

/** Responde uma resposta a story com o primeiro fluxo que serve. */
export async function attendStoryReply(input: {
  message: StoryReply;
  flows: AutomationRow[];
  igUserId: string;
  token: string;
  report: EngineReport;
}): Promise<void> {
  const { message, flows, igUserId, token, report } = input;
  // Já tem registro, ou a Meta pediu para esperar (a próxima leitura do direct encontra de novo).
  if (handled.has(message.id) || isPaused()) return;
  const sentAt = new Date(message.createdTime).getTime();
  if (!sentAt || Date.now() - sentAt > MESSAGING_WINDOW) return;

  // Primeiro fluxo que serve: os com palavra-chave têm prioridade sobre o "qualquer resposta".
  const ordered = [...flows].sort((a, b) => Number(a.keywords.length === 0) - Number(b.keywords.length === 0));
  for (const flow of ordered) {
    if (sentAt < new Date(flow.starts_at).getTime()) continue;
    const keyword = flow.keywords.length === 0 ? "(qualquer resposta)" : findKeyword(message.text ?? "", flow.keywords);
    if (!keyword) continue;

    const comment = {
      id: message.id,
      text: message.text ?? "(resposta ao story)",
      timestamp: message.createdTime,
      username: message.fromUsername,
      fromId: message.fromId,
    };
    tally(report, await processComment({ token, igUserId, flow, comment, keyword, report }));
    return;
  }
}

/** Manda o link a quem respondeu um story. É um direct comum: a conversa fica aberta por 24 horas. */
async function answerStory(input: ClaimedComment): Promise<Outcome> {
  const { token, flow, igUserId, comment, finish, hold, report = newReport() } = input;
  const personId = comment.fromId!;
  if (Date.now() - new Date(comment.timestamp).getTime() > MESSAGING_WINDOW) {
    await finish({ dm_status: "skipped_old", reply_status: "skipped" });
    return "old";
  }
  if (await alreadyReceived(flow.id, personId)) {
    await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
    await recordContact(flow, comment, false);
    return "duplicate";
  }

  let messageId: string | null = null;
  let problem: string | null = null;
  try {
    const sent = await sendAtMostTwice(comment.id, () =>
      deliverLink(token, igUserId, personId, flow, linkVars(flow, comment.username)),
    );
    messageId = sent.messageId;
    if (sent.unsure) problem = "A Meta não respondeu às duas tentativas de envio: não dá para saber se o link chegou.";
  } catch (err) {
    const later = await postpone(err, comment.id, hold);
    if (later) {
      report.errors.push({ automationId: flow.id, error: `Story @${comment.username}: ${errorMessage(err)} (vai tentar de novo)` });
      return later;
    }
    problem = errorMessage(err);
  }
  if (problem) {
    await finish({ dm_status: "failed", dm_error: problem, reply_status: "skipped" });
    await recordContact(flow, comment, false);
    return "failed";
  }

  // Registra o link na mesma hora: se o servidor desligar agora, ele não sai de novo.
  const [followupError] = await Promise.all([
    sendFollowupAfterLink({ token, igUserId, flow, personId, username: comment.username, repliedAt: comment.timestamp, report }),
    mustSave(() => finish({ dm_status: "sent", dm_message_id: messageId, dm_error: null, reply_status: "skipped" })),
  ]);
  if (followupError) await finish({ dm_error: followupError });
  await recordContact(flow, comment, true);
  return "sent";
}

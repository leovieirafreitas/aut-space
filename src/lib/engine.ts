import "server-only";
import { db } from "./db";
import { decryptSecret } from "./crypto";
import {
  getMetaUsage,
  getFollowStatus,
  listComments,
  listRecentCommentsByMedia,
  listRecentConversations,
  replyToComment,
  sendMessage,
  sendPrivateReply,
  sendPrivateReplyMessage,
  buttonTemplate,
  type ConversationSummary,
  type InstagramComment,
  type LinkButton,
} from "./instagram";
import { findKeyword, normalize, renderTemplate } from "./matching";

/*
  Motor dos gatilhos (Fase 1). É chamado a cada 10 segundos (pg_cron → /api/cron/run-automations), mas só fala
  com a Meta dentro de um orçamento: ela limita os pedidos por hora do aplicativo, e estourar bloqueia tudo.
  - direct: lido a cada 30 s (60 s ou 2 min quando o medidor da Meta sobe);
  - comentários: UMA chamada por minuto traz os comentários novos de todos os posts recentes da conta.
  Em cada leitura:
  1. pega os gatilhos ativos e trava os que têm comentário novo, para não rodar em dobro;
  2. separa os comentários novos de cada post (do mais novo para o mais velho, até onde já tinha lido);
  3. para cada comentário que bate com uma palavra-chave: "reserva" o comentário no banco
     (comment_id é único, então nunca processa duas vezes), manda o direct e a resposta pública;
  4. registra o contato.

  Portão de seguidor (modelos follow_gate e gift_followers):
  - no comentário, confere se a pessoa segue a conta: segue → manda o link; não segue → manda o pedido
    para seguir e responder no direct, e abre um "portão" para ela;
  - a cada leitura do direct, olha as conversas: quem respondeu abre 24h de conversa (regra da Meta).
    Nessa janela, confere se já segue e manda o link assim que seguir. A cada resposta sem seguir, um lembrete.
*/

const DAY = 24 * 60 * 60 * 1000;
/** A Meta aceita resposta privada até 7 dias depois do comentário. */
const PRIVATE_REPLY_WINDOW = 7 * DAY;
/** A Meta aceita 750 respostas privadas por hora por conta: usamos no máximo 700 na última hora. */
const MAX_PRIVATE_REPLIES_PER_HOUR = 700;
/** Teto por rodada, para cada rodada de 10 s terminar rápido. */
const MAX_DMS_PER_ACCOUNT_PER_RUN = 20;
/** Releitura de segurança: volta 15 minutos antes da última leitura. */
const OVERLAP_MS = 15 * 60 * 1000;
/** No máximo 4 páginas (200 comentários) por gatilho a cada execução. */
const MAX_PAGES = 4;
const LOCK_MS = 55 * 1000;
/** Janela de conversa da Meta depois da última mensagem da pessoa (com 5 min de folga). */
const MESSAGING_WINDOW = DAY - 5 * 60 * 1000;
/** Portão aberto há mais de 7 dias sem seguir é encerrado. */
const GATE_TTL = 7 * DAY;
/** Depois do "Já segui", reconfere em silêncio por este tempo antes de mandar o lembrete. */
const NUDGE_GRACE_MS = 8_000;
/**
 * O banco (pg_cron + engine_tick) chama o motor 1 vez por minuto, ou a cada 30 s quando há movimento.
 * Os intervalos abaixo valem por tempo, não por número de chamadas, e têm folga de alguns segundos:
 * uma chamada que chega 1 s adiantada não pode pular a leitura e dobrar a espera.
 */
const SLACK_MS = 10_000;
/** De quanto em quanto tempo o direct é lido (30 s, 60 s, 2 min), conforme o medidor da Meta. */
const DIRECT_EVERY_MS = { normal: 30_000, devagar: 60_000, essencial: 2 * 60_000 } as const;
/** Faxina (envios interrompidos, portões vencidos): no máximo 1 vez por minuto. */
const HOUSEKEEPING_EVERY_MS = 60_000;
/** De quanto em quanto tempo os comentários da conta são lidos (uma chamada para todos os posts recentes). */
const COMMENTS_EVERY_MS = { normal: 60_000, devagar: 2 * 60_000, essencial: 5 * 60_000 } as const;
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
const STORY_TEMPLATE = "story_reply";
/** Quantos fluxos de comentário são lidos ao mesmo tempo. */
const FLOW_CONCURRENCY = 8;
/** Só o toque em "Já segui" (ou a pessoa escrevendo "segui") faz o sistema responder no portão. */
const isGateTap = (text: string | null) => text != null && normalize(text).includes("segui");
/** Depois do último "Já segui", confere se a pessoa seguiu por até 15 min (só leitura, nenhuma mensagem). */
const GATE_CHECK_AFTER_TAP_MS = 15 * 60 * 1000;

/** Conversas recentes do direct, lidas uma vez por conta em cada rodada e divididas entre story, portão e mensagem seguinte. */
type DirectCache = Map<string, Promise<ConversationSummary[]>>;

/**
 * Lê o direct da conta: as 25 conversas mais recentes, com as últimas mensagens, em UMA chamada.
 * Quem responde um story ou toca em "Já segui" sobe para o topo da lista, então aparece aqui.
 * Não ler conversa por conversa: a Meta bloqueia o aplicativo por excesso de pedidos (erro #4).
 */
function recentDirect(cache: DirectCache, token: string, igUserId: string, accountId: string): Promise<ConversationSummary[]> {
  let pending = cache.get(accountId);
  if (!pending) {
    pending = listRecentConversations(token, igUserId, 25, 4);
    cache.set(accountId, pending);
  }
  return pending;
}

type AutomationRow = {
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
 * Leitura leve dos fluxos (roda a cada 10 s): sem os textos e sem o token. Os textos só são carregados
 * quando há comentário ou resposta para atender (loadConfigs), e o token só quando vai falar com a Meta.
 * Antes a lista ia inteira toda rodada e era a maior parte do tráfego de saída do Supabase.
 */
const LIGHT_AUTOMATION_COLUMNS =
  "id, account_id, media_id, template, keywords, starts_at, last_polled_at, created_at, accounts(id, ig_user_id, username, status, meta_paused_until, meta_pause_level)";
const CONFIG_COLUMNS =
  "id, dm_text, link_url, buttons, followup_text, followup_buttons, followup_label, public_reply_text, gate_text, nudge_text";

/** Completa os fluxos com os textos (uma consulta para todos que ainda não têm). */
async function loadConfigs(flows: AutomationRow[]) {
  const missing = flows.filter((f) => f.dm_text === undefined);
  if (missing.length === 0) return;
  const { data, error } = await db()
    .from("automations")
    .select(CONFIG_COLUMNS)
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

/**
 * Reserva uma tarefa periódica no banco (engine_state): devolve true se passou o intervalo desde a última vez,
 * já marcando agora. Atômico: duas chamadas ao mesmo tempo nunca fazem a mesma leitura.
 */
async function claimPeriodic(column: "last_direct_at" | "last_housekeeping_at", everyMs: number): Promise<boolean> {
  const now = new Date();
  const before = new Date(now.getTime() - Math.max(0, everyMs - SLACK_MS)).toISOString();
  const { data, error } = await db()
    .from("engine_state")
    .update({ [column]: now.toISOString() })
    .eq("id", 1)
    .or(`${column}.is.null,${column}.lt.${before}`)
    .select("id");
  // Sem a tabela (ou erro no banco): faz a leitura, como antes. Melhor ler a mais do que deixar alguém sem resposta.
  if (error) return true;
  return (data ?? []).length > 0;
}

export type EngineReport = {
  startedAt: string;
  automations: number;
  skippedLocked: number;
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
  /** Fluxos que não foram lidos nesta rodada para poupar pedidos à Meta. */
  skippedPace?: number;
  /** Medidor da Meta no fim da rodada (% do limite usado). */
  metaUsagePct?: number;
  /** Quanto tempo (ms) cada etapa levou, para diagnóstico. */
  timings?: Record<string, number>;
  errors: { automationId: string; error: string }[];
};

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Enquanto a Meta estiver recusando por excesso de pedidos, o direct espera até este instante. */
let metaPausedUntil = 0;
/** A Meta recusou porque o comentário já recebeu resposta privada: a mensagem já foi entregue antes. */
const alreadyReplied = (err: unknown) =>
  /já tem uma resposta|already (been )?replied|already has a (private )?reply/i.test(errorMessage(err));

/** Nível da pausa (cada novo bloqueio seguido dobra o tempo: 5, 10, 20, 40, 60 min). */
let metaPauseLevel = 0;
let pauseSaved: PromiseLike<unknown> | null = null;

/** Erro de limite de pedidos da Meta (#4, #17, #32, #613)? Se for, pausa tudo que fala com a Meta, em todos os servidores. */
function noteRateLimit(err: unknown): boolean {
  const limited = /\(#(4|17|32|613)\)|request limit|rate limit/i.test(errorMessage(err));
  if (limited && Date.now() >= metaPausedUntil - 5_000) {
    // A Meta orienta parar de vez: chamar durante o bloqueio só aumenta a conta e prolonga o bloqueio.
    const minutes = Math.min(60, 5 * 2 ** metaPauseLevel);
    const regain = getMetaUsage().regainMinutes;
    metaPausedUntil = Date.now() + Math.max(minutes, regain) * 60_000;
    metaPauseLevel = Math.min(metaPauseLevel + 1, 5);
    pauseSaved = db()
      .from("accounts")
      .update({ meta_paused_until: new Date(metaPausedUntil).toISOString(), meta_pause_level: metaPauseLevel })
      .neq("status", "expired")
      .then(() => null, () => null);
  }
  return limited;
}

/** Lê a pausa compartilhada (vale para todos os servidores) antes de falar com a Meta. */
async function loadMetaPause() {
  const { data } = await db()
    .from("accounts")
    .select("meta_paused_until, meta_pause_level")
    .neq("status", "expired")
    .order("meta_paused_until", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle<{ meta_paused_until: string | null; meta_pause_level: number }>();
  if (!data) return;
  metaPausedUntil = Math.max(metaPausedUntil, data.meta_paused_until ? new Date(data.meta_paused_until).getTime() : 0);
  metaPauseLevel = Math.max(metaPauseLevel, data.meta_pause_level ?? 0);
}

/** Aplica a pausa lida junto com os fluxos (accounts.meta_paused_until / meta_pause_level). */
function applyMetaPause(accounts: (AutomationRow["accounts"])[]) {
  for (const account of accounts) {
    if (!account || account.status === "expired") continue;
    if (account.meta_paused_until) metaPausedUntil = Math.max(metaPausedUntil, new Date(account.meta_paused_until).getTime());
    metaPauseLevel = Math.max(metaPauseLevel, account.meta_pause_level ?? 0);
  }
}

/** Uma rodada inteira sem bloqueio depois de uma pausa: volta o nível ao zero. */
async function clearMetaPauseLevel() {
  if (metaPauseLevel === 0 || Date.now() < metaPausedUntil) return;
  metaPauseLevel = 0;
  await db().from("accounts").update({ meta_pause_level: 0 }).neq("status", "expired");
}

/**
 * Ritmo conforme o medidor da Meta: quanto do limite de pedidos já foi usado.
 *  - até 50%: normal (direct a cada 30 s, comentários a cada 1 min);
 *  - 50 a 75%: devagar (direct a cada 1 min, comentários a cada 2 min);
 *  - acima de 75%: só o essencial (direct a cada 2 min, comentários a cada 5 min);
 *  - bloqueado: nada até liberar.
 */
function metaPace(): "normal" | "devagar" | "essencial" | "parado" {
  if (Date.now() < metaPausedUntil) return "parado";
  const usage = getMetaUsage();
  if (Date.now() - usage.at > 15 * 60_000) return "normal";
  if (usage.regainMinutes > 0) {
    metaPausedUntil = Date.now() + usage.regainMinutes * 60_000;
    return "parado";
  }
  if (usage.pct >= 75) return "essencial";
  if (usage.pct >= 50) return "devagar";
  return "normal";
}

/** Roda todos os gatilhos ativos, ou só um (botão "Verificar agora"). */
export async function runAutomations(options: { automationId?: string; accountId?: string } = {}): Promise<EngineReport> {
  const report: EngineReport = {
    startedAt: new Date().toISOString(),
    automations: 0,
    skippedLocked: 0,
    matched: 0,
    sent: 0,
    failed: 0,
    duplicates: 0,
    gated: 0,
    gateDelivered: 0,
    gateNudged: 0,
    followups: 0,
    errors: [],
  };

  /** "Verificar agora" de um fluxo (ou de uma conta): ignora o ritmo (mas nunca o bloqueio da Meta). */
  const manual = Boolean(options.automationId || options.accountId);

  let query = db().from("automations").select(LIGHT_AUTOMATION_COLUMNS).eq("active", true);
  if (options.automationId) query = query.eq("id", options.automationId);
  if (options.accountId) query = query.eq("account_id", options.accountId);
  const { data, error } = await query.returns<AutomationRow[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);

  // A pausa compartilhada vem junto com os fluxos (mesma consulta); sem fluxo ativo, lê à parte.
  if (data && data.length > 0) applyMetaPause(data.map((a) => a.accounts));
  else await loadMetaPause();
  const startPace = metaPace();
  if (startPace === "parado") return report;

  const housekeeping = manual || (await claimPeriodic("last_housekeeping_at", HOUSEKEEPING_EVERY_MS));
  if (housekeeping) {
    // Comentários que ficaram "em andamento" (o envio foi interrompido no meio): voltam para a fila.
    try {
      await recoverStalePending();
    } catch (err) {
      report.errors.push({ automationId: "recuperacao", error: errorMessage(err) });
    }
    try {
      await expireOldWaits();
    } catch (err) {
      report.errors.push({ automationId: "faxina", error: errorMessage(err) });
    }
  }

  const tokens = new Map<string, string>();
  // Limite de respostas privadas por conta: consultado uma vez (a consulta fica guardada) e descontado conforme envia.
  const dmBudget = new Map<string, Promise<number>>();
  const dmUsed = new Map<string, number>();

  // 1º o direct, que é onde a pessoa está esperando: resposta a story, "Já segui" e mensagem seguinte.
  const direct = async () => {
    if (metaPace() === "parado") return;
    // As três etapas olham as mesmas conversas: uma leitura só por conta, por rodada.
    const cache: DirectCache = new Map();
    try {
      await runStoryReplies(report, tokens, (data ?? []).filter((a) => a.template === STORY_TEMPLATE), cache);
    } catch (err) {
      report.errors.push({ automationId: options.automationId ?? "story", error: errorMessage(err) });
    }
    try {
      await runFollowGates(report, tokens, options.automationId, options.accountId, cache);
    } catch (err) {
      report.errors.push({ automationId: options.automationId ?? "portao", error: errorMessage(err) });
    }
    try {
      await runFollowups(report, tokens, options.automationId, options.accountId, cache);
    } catch (err) {
      report.errors.push({ automationId: options.automationId ?? "seguinte", error: errorMessage(err) });
    }
  };
  const timings: Record<string, number> = {};
  report.timings = timings;
  const clock = async <T,>(label: string, work: () => Promise<T>): Promise<T> => {
    const start = Date.now();
    try {
      return await work();
    } finally {
      timings[label] = (timings[label] ?? 0) + (Date.now() - start);
    }
  };
  // Cada leitura do direct é um pedido à Meta: no máximo a cada 30 s (60 s ou 2 min se o medidor subir).
  const directDue = manual || (await claimPeriodic("last_direct_at", DIRECT_EVERY_MS[startPace]));
  if (directDue) await clock("direct", direct);

  const skipped = (count = 1) => {
    report.skippedPace = (report.skippedPace ?? 0) + count;
  };

  // 2º os comentários. `preloaded` são os comentários que já vieram na leitura da conta; sem ele, lê o post.
  const processFlow = async (automation: AutomationRow, preloaded?: { comments: InstagramComment[]; readAt: Date }) => {
    const account = automation.accounts;
    if (!account || account.status === "expired") return;

    if (!(await clock("trava", () => acquireLock(automation.id)))) {
      report.skippedLocked++;
      return;
    }

    try {
      const token = await accountToken(tokens, account.id);
      if (!dmBudget.has(account.id)) dmBudget.set(account.id, privateReplyBudget(account.id));

      const pollStartedAt = preloaded?.readAt ?? new Date();
      const comments = preloaded?.comments ?? (await clock("meta_comentarios", () => fetchNewComments(token, automation)));
      const candidates = comments
        .filter((c) => c.fromId !== account.ig_user_id && c.username !== account.username)
        .map((c) => ({ comment: c, keyword: findKeyword(c.text, automation.keywords) }))
        .filter((c): c is { comment: InstagramComment; keyword: string } => c.keyword !== null)
        // processa do mais antigo para o mais novo
        .reverse();
      // Os textos do fluxo só são carregados quando há alguém para atender.
      if (candidates.length > 0) await loadConfigs([automation]);

      let budgetExhausted = false;
      for (const { comment, keyword } of candidates) {
        const used = dmUsed.get(account.id) ?? 0;
        if ((await dmBudget.get(account.id)!) - used <= 0) {
          budgetExhausted = true;
          break;
        }
        const outcome = await processComment({ token, automation, igUserId: account.ig_user_id, comment, keyword });
        if (outcome === "already") continue;
        if (outcome === "deferred") {
          budgetExhausted = true; // não avança a leitura: tenta de novo quando a Meta liberar
          break;
        }
        report.matched++;
        if (outcome === "sent" || outcome === "gated") {
          if (outcome === "sent") report.sent++;
          else report.gated++;
          dmUsed.set(account.id, (dmUsed.get(account.id) ?? 0) + 1);
        } else if (outcome === "duplicate") report.duplicates++;
        else if (outcome === "failed") report.failed++;
      }

      // Se parou pelo limite, não avança a leitura: o resto sai na próxima execução.
      await db()
        .from("automations")
        .update({
          ...(budgetExhausted ? {} : { last_polled_at: pollStartedAt.toISOString() }),
          last_error: null,
          locked_until: null,
        })
        .eq("id", automation.id);
    } catch (err) {
      noteRateLimit(err);
      const message = errorMessage(err);
      report.errors.push({ automationId: automation.id, error: message });
      await db().from("automations").update({ last_error: message, locked_until: null }).eq("id", automation.id);
    }
  };

  const polledAt = (a: AutomationRow) => (a.last_polled_at ? new Date(a.last_polled_at).getTime() : 0);

  /**
   * Comentários de uma conta: UMA chamada traz os comentários mais novos dos posts recentes, e só os fluxos
   * com comentário novo que bate com a palavra seguem adiante. Devolve o que ainda precisa ser processado.
   */
  const readAccount = async (flows: AutomationRow[]): Promise<(() => Promise<void>)[]> => {
    const pace = metaPace();
    if (pace === "parado") {
      skipped(flows.length);
      return [];
    }
    const account = flows[0].accounts!;
    // A última leitura da conta fica registrada nos próprios fluxos (last_polled_at).
    if (Date.now() - Math.max(...flows.map(polledAt)) < COMMENTS_EVERY_MS[pace] - SLACK_MS) {
      skipped(flows.length);
      return [];
    }

    const token = await accountToken(tokens, account.id);
    const readAt = new Date();
    let recent: Awaited<ReturnType<typeof listRecentCommentsByMedia>> | null = null;
    try {
      recent = await clock("meta_comentarios", () => listRecentCommentsByMedia(token, account.ig_user_id));
    } catch (err) {
      report.errors.push({ automationId: `conta ${account.id}`, error: `Comentários: ${errorMessage(err)}` });
      if (noteRateLimit(err)) return [];
      // A lista falhou por outro motivo: os fluxos são lidos um a um, devagar (abaixo).
    }

    const work: (() => Promise<void>)[] = [];
    const quiet: string[] = [];
    for (const flow of flows) {
      const entry = recent?.get(flow.media_id);
      if (!entry) {
        // Post antigo (fora da lista dos recentes) ou lista indisponível: lido sozinho, de vez em quando.
        if (Date.now() - polledAt(flow) >= OLD_POST_EVERY_MS[pace]) work.push(() => processFlow(flow));
        else skipped();
        continue;
      }
      const cutoff = commentCutoff(flow);
      const fresh = entry.comments.filter((c) => new Date(c.timestamp).getTime() >= cutoff);
      if (entry.more && fresh.length > 0 && fresh.length === entry.comments.length) {
        // Chegaram mais comentários do que a lista traz: lê o post inteiro.
        work.push(() => processFlow(flow));
      } else if (fresh.some((c) => findKeyword(c.text, flow.keywords) !== null)) {
        work.push(() => processFlow(flow, { comments: fresh, readAt }));
      } else {
        quiet.push(flow.id);
      }
    }
    // Fluxos sem comentário novo com a palavra: só registra a leitura, numa operação.
    if (quiet.length > 0) {
      await db().from("automations").update({ last_polled_at: readAt.toISOString(), last_error: null }).in("id", quiet);
    }
    return work;
  };

  const commentFlows = (data ?? []).filter(
    (a) => a.template !== STORY_TEMPLATE && a.accounts && a.accounts.status !== "expired",
  );
  report.automations += commentFlows.length;
  const flowsStart = Date.now();
  const queue: (() => Promise<void>)[] = [];
  if (manual) {
    queue.push(...commentFlows.map((flow) => () => processFlow(flow)));
  } else {
    const byAccount = new Map<string, AutomationRow[]>();
    for (const flow of commentFlows) byAccount.set(flow.account_id, [...(byAccount.get(flow.account_id) ?? []), flow]);
    for (const flows of byAccount.values()) queue.push(...(await readAccount(flows)));
  }
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await next();
  };
  await Promise.all(Array.from({ length: Math.min(FLOW_CONCURRENCY, queue.length) }, worker));
  timings.comentarios_total = Date.now() - flowsStart;

  report.metaUsagePct = getMetaUsage().pct;
  if (pauseSaved) await pauseSaved;
  else if (report.errors.length === 0) await clearMetaPauseLevel();

  return report;
}

/**
 * Um comentário fica "pending" só durante o envio. Se continua assim depois de 5 min, o envio foi interrompido
 * (servidor reiniciado, tempo esgotado): apaga a reserva e faz o fluxo reler os comentários desde aquele momento,
 * para a pessoa ainda receber. Só banco, nenhum pedido à Meta.
 */
async function recoverStalePending() {
  const { data: stale } = await db()
    .from("automation_runs")
    .select("id, automation_id, commented_at, created_at")
    .eq("dm_status", "pending")
    .lt("created_at", new Date(Date.now() - 5 * 60_000).toISOString())
    .gt("created_at", new Date(Date.now() - PRIVATE_REPLY_WINDOW).toISOString())
    .limit(50)
    .returns<{ id: string; automation_id: string; commented_at: string | null; created_at: string }[]>();
  if (!stale?.length) return;
  const rewind = new Map<string, number>();
  for (const run of stale) {
    const at = new Date(run.commented_at ?? run.created_at).getTime();
    rewind.set(run.automation_id, Math.min(rewind.get(run.automation_id) ?? Infinity, at));
  }
  await db().from("automation_runs").delete().in("id", stale.map((r) => r.id)).eq("dm_status", "pending");
  for (const [id, at] of rewind) {
    // A leitura já volta 15 min sozinha (OVERLAP_MS); recua o resto para alcançar o comentário.
    await db()
      .from("automations")
      .update({ last_polled_at: new Date(at - 60_000 + OVERLAP_MS).toISOString() })
      .eq("id", id)
      .gt("last_polled_at", new Date(at - 60_000 + OVERLAP_MS).toISOString());
  }
  console.log(`[gatilhos] ${stale.length} comentário(s) interrompido(s) voltaram para a fila`);
}

async function acquireLock(automationId: string): Promise<boolean> {
  const now = new Date();
  const { data, error } = await db()
    .from("automations")
    .update({ locked_until: new Date(now.getTime() + LOCK_MS).toISOString() })
    .eq("id", automationId)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("id");
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).length > 0;
}

/** A partir de quando um comentário é novo: início do gatilho e última leitura (com folga de 15 min). */
function commentCutoff(automation: AutomationRow): number {
  const startsAt = new Date(automation.starts_at).getTime();
  const lastPolled = automation.last_polled_at ? new Date(automation.last_polled_at).getTime() - OVERLAP_MS : 0;
  return Math.max(startsAt, lastPolled, Date.now() - PRIVATE_REPLY_WINDOW);
}

/** Lê o post: comentários novos, do mais novo para o mais velho. */
async function fetchNewComments(token: string, automation: AutomationRow): Promise<InstagramComment[]> {
  const cutoff = commentCutoff(automation);

  const result: InstagramComment[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { comments, next } = await listComments(token, automation.media_id, after);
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

type Outcome = "already" | "sent" | "gated" | "failed" | "duplicate" | "old" | "deferred";

async function processComment(input: {
  token: string;
  automation: AutomationRow;
  igUserId: string;
  comment: InstagramComment;
  keyword: string;
}): Promise<Outcome> {
  const { token, automation, igUserId, comment, keyword } = input;

  // 1. Reserva o comentário. Se já existe, outra execução cuidou dele.
  const { data: claimed, error: claimError } = await db()
    .from("automation_runs")
    .upsert(
      {
        automation_id: automation.id,
        account_id: automation.account_id,
        comment_id: comment.id,
        media_id: automation.media_id,
        commenter_id: comment.fromId,
        commenter_username: comment.username,
        comment_text: comment.text,
        commented_at: comment.timestamp || null,
        keyword,
      },
      { onConflict: "comment_id", ignoreDuplicates: true },
    )
    .select("id");
  if (claimError) throw new Error(`Supabase: ${claimError.message}`);
  const runId = claimed?.[0]?.id as string | undefined;
  if (!runId) return "already";

  const finish = (fields: Record<string, unknown>) => db().from("automation_runs").update(fields).eq("id", runId);

  // 2. Fora da janela de 7 dias da Meta.
  if (comment.timestamp && Date.now() - new Date(comment.timestamp).getTime() > PRIVATE_REPLY_WINDOW) {
    await finish({ dm_status: "skipped_old", reply_status: "skipped" });
    return "old";
  }

  if (isGate(automation.template)) {
    return processGateComment({
      token,
      automation,
      igUserId,
      comment,
      finish,
      release: () => db().from("automation_runs").delete().eq("id", runId),
    });
  }

  // 3. Um direct por pessoa por gatilho.
  if (comment.fromId) {
    const { count } = await db()
      .from("automation_runs")
      .select("id", { count: "exact", head: true })
      .eq("automation_id", automation.id)
      .eq("commenter_id", comment.fromId)
      .eq("dm_status", "sent");
    if ((count ?? 0) > 0) {
      await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
      await recordContact(automation, comment, false);
      return "duplicate";
    }
  }

  // 4. Direct (resposta privada) com os botões de link.
  const vars = linkVars(automation, comment.username);
  let dmSent = false;
  try {
    const dm = await sendLinkPrivateReply(token, igUserId, comment.id, automation, vars);
    dmSent = true;
    await finish({ dm_status: "sent", dm_message_id: dm.messageId, dm_error: null });
    await queueFollowup(automation, comment);
  } catch (err) {
    if (noteRateLimit(err)) {
      // Limite da Meta: solta a reserva; o comentário é atendido quando liberar (a leitura tem 15 min de folga).
      await db().from("automation_runs").delete().eq("id", runId);
      return "deferred";
    }
    if (alreadyReplied(err)) {
      // Já tinha saído numa tentativa anterior (interrompida antes de registrar): conta como enviado.
      await finish({ dm_status: "sent", dm_error: null, reply_status: "skipped" });
      await recordContact(automation, comment, true);
      return "duplicate";
    }
    await finish({ dm_status: "failed", dm_error: errorMessage(err), reply_status: "skipped" });
  }

  // 5. Resposta pública (só se o direct saiu).
  if (dmSent) {
    if (automation.public_reply_text) {
      try {
        const reply = await replyToComment(token, comment.id, renderTemplate(automation.public_reply_text, vars));
        await finish({ reply_status: "sent", reply_id: reply.id, reply_error: null });
      } catch (err) {
        await finish({ reply_status: "failed", reply_error: errorMessage(err) });
      }
    } else {
      await finish({ reply_status: "skipped" });
    }
  }

  await recordContact(automation, comment, dmSent);
  return dmSent ? "sent" : "failed";
}

async function recordContact(automation: AutomationRow, comment: InstagramComment, dmSent: boolean) {
  if (!comment.fromId) return;
  await db().rpc("record_contact", {
    p_account_id: automation.account_id,
    p_ig_scoped_id: comment.fromId,
    p_username: comment.username,
    p_automation_id: automation.id,
    p_comment_text: comment.text,
    p_dm_sent: dmSent,
  });
}

type Finish = (fields: Record<string, unknown>) => PromiseLike<unknown>;
/** Solta a reserva do comentário (para ser atendido de novo depois). */
type Release = () => PromiseLike<unknown>;

/** Comentário num gatilho com portão: segue → link; não segue → pedido para seguir e abre o portão. */
async function processGateComment(input: {
  token: string;
  automation: AutomationRow;
  igUserId: string;
  comment: InstagramComment;
  finish: Finish;
  release: Release;
}): Promise<Outcome> {
  const { token, automation, igUserId, comment, finish, release } = input;
  if (!comment.fromId) {
    await finish({ dm_status: "failed", dm_error: "Comentário sem o ID de quem comentou.", reply_status: "skipped" });
    return "failed";
  }

  const { data: gate } = await db()
    .from("follow_gates")
    .select("id, status")
    .eq("automation_id", automation.id)
    .eq("commenter_id", comment.fromId)
    .maybeSingle<{ id: string; status: string }>();

  if (gate?.status === "delivered") {
    await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
    await recordContact(automation, comment, false);
    return "duplicate";
  }

  const vars = linkVars(automation, comment.username);
  let follows: boolean | null;
  try {
    follows = await getFollowStatus(token, comment.fromId);
  } catch (err) {
    // Quem nunca mandou mensagem para a conta ainda não deu consentimento: a Meta não deixa ler o perfil
    // (erro #230). Nesse caso vai o pedido com o botão "Já segui"; quando a pessoa toca, abre a conversa
    // e o portão consegue conferir se ela segue.
    if (noteRateLimit(err)) {
      await release();
      return "deferred";
    }
    if (!/\(#230\)|consent/i.test(errorMessage(err))) {
      await finish({ dm_status: "failed", dm_error: `Conferir se segue: ${errorMessage(err)}`, reply_status: "skipped" });
      return "failed";
    }
    follows = false;
  }

  // Já tem portão aberto e ainda não segue: não manda outro pedido (nada de spam).
  if (gate && !follows) {
    await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
    await recordContact(automation, comment, false);
    return "duplicate";
  }

  let messageId: string | null = null;
  try {
    if (follows) {
      messageId = (await sendLinkPrivateReply(token, igUserId, comment.id, automation, vars)).messageId;
      await queueFollowup(automation, comment);
    } else {
      const gateText = renderTemplate(automation.gate_text ?? automation.dm_text, vars);
      try {
        // Tenta com o botão "Já segui"; se a Meta não aceitar botão na resposta privada, vai só texto.
        messageId = (await sendPrivateReply(token, igUserId, comment.id, gateText, [GATE_BUTTON])).messageId;
      } catch {
        messageId = (await sendPrivateReply(token, igUserId, comment.id, gateText + GATE_BUTTON_FALLBACK)).messageId;
      }
    }
  } catch (err) {
    if (noteRateLimit(err)) {
      await release();
      return "deferred";
    }
    if (!alreadyReplied(err)) {
      await finish({ dm_status: "failed", dm_error: errorMessage(err), reply_status: "skipped" });
      await recordContact(automation, comment, false);
      return "failed";
    }
    // Já tinha saído numa tentativa anterior: segue como entregue e abre o portão normalmente.
  }

  const now = new Date().toISOString();
  await finish({ dm_status: follows ? "sent" : "gated", dm_message_id: messageId, dm_error: null });
  await db()
    .from("follow_gates")
    .upsert(
      {
        automation_id: automation.id,
        account_id: automation.account_id,
        commenter_id: comment.fromId,
        commenter_username: comment.username,
        comment_id: comment.id,
        status: follows ? "delivered" : "waiting_reply",
        ...(follows ? { delivered_at: now, delivered_message_id: messageId } : {}),
        last_checked_at: now,
      },
      { onConflict: "automation_id,commenter_id" },
    );

  if (automation.public_reply_text) {
    try {
      const reply = await replyToComment(token, comment.id, renderTemplate(automation.public_reply_text, vars));
      await finish({ reply_status: "sent", reply_id: reply.id, reply_error: null });
    } catch (err) {
      await finish({ reply_status: "failed", reply_error: errorMessage(err) });
    }
  } else {
    await finish({ reply_status: "skipped" });
  }

  await recordContact(automation, comment, Boolean(follows));
  return follows ? "sent" : "gated";
}

type GateRow = {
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

/** Portões e mensagens seguintes velhos demais são encerrados (rodada de faxina, uma por minuto). */
async function expireOldWaits() {
  const cutoff = new Date(Date.now() - GATE_TTL).toISOString();
  await db().from("follow_gates").update({ status: "expired" }).in("status", ["waiting_reply", "waiting_follow"]).lt("created_at", cutoff);
  await db().from("followups").update({ status: "expired" }).eq("status", "waiting_reply").lt("created_at", cutoff);
}

/**
 * Portões abertos: lê as conversas recentes do direct de cada conta, registra quem respondeu
 * e, dentro das 24h da Meta, confere se já segue. Segue → manda o link. Não segue → lembrete
 * (um por resposta da pessoa).
 */
async function runFollowGates(
  report: EngineReport,
  tokens: Map<string, string>,
  automationId?: string,
  onlyAccountId?: string,
  cache: DirectCache = new Map(),
) {
  const now = Date.now();

  // Quais contas têm gente no portão (sem baixar a lista de pessoas).
  let accountIds: string[];
  if (onlyAccountId) accountIds = [onlyAccountId];
  else {
    const { data: ids, error: idsError } = await db().rpc("open_gate_accounts");
    if (idsError) throw new Error(`Supabase: ${idsError.message}`);
    accountIds = ((ids ?? []) as unknown[]).map(String);
  }
  if (accountIds.length === 0) return;

  const { data: accountRows, error: accountsError } = await db()
    .from("accounts")
    .select("id, ig_user_id, status")
    .in("id", accountIds)
    .returns<{ id: string; ig_user_id: string; status: string }[]>();
  if (accountsError) throw new Error(`Supabase: ${accountsError.message}`);

  // Textos do fluxo, carregados uma vez por fluxo e só quando alguém do portão vai receber mensagem.
  const configs = new Map<string, Promise<GateRow["automations"]>>();
  const gateConfig = (id: string) => {
    if (!configs.has(id)) {
      configs.set(
        id,
        (async () => {
          const { data: row, error: configError } = await db()
            .from("automations")
            .select("dm_text, nudge_text, link_url, buttons, followup_text, followup_buttons, followup_label, active")
            .eq("id", id)
            .single<NonNullable<GateRow["automations"]>>();
          if (configError) throw new Error(`Supabase: ${configError.message}`);
          return row;
        })(),
      );
    }
    return configs.get(id)!;
  };

  for (const account of accountRows ?? []) {
    if (account.status === "expired") continue;
    const accountId = account.id;
    const token = await accountToken(tokens, accountId);

    // Última mensagem de cada pessoa nas conversas recentes.
    // Se a leitura do direct desta conta falhar, as outras contas seguem normalmente.
    let conversations: ConversationSummary[];
    try {
      conversations = await recentDirect(cache, token, account.ig_user_id, accountId);
    } catch (err) {
      report.errors.push({ automationId: `conta ${accountId}`, error: `Direct: ${errorMessage(err)}` });
      continue;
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
    // conferidas. Quem está parado no portão nem sai do banco.
    const tappers = [...lastFromPerson.keys()].filter((id) => /^[0-9]+$/.test(id));
    const recentTap = new Date(now - GATE_CHECK_AFTER_TAP_MS).toISOString();
    let query = db()
      .from("follow_gates")
      .select(
        "id, automation_id, account_id, comment_id, commenter_id, commenter_username, status, last_user_message_id, last_user_message_at, nudged_message_id, checks, last_checked_at, created_at, automations!inner(active)",
      )
      .eq("account_id", accountId)
      .in("status", ["waiting_reply", "waiting_follow"])
      .eq("automations.active", true)
      .or(
        tappers.length > 0
          ? `commenter_id.in.(${tappers.join(",")}),last_user_message_at.gt.${recentTap}`
          : `last_user_message_at.gt.${recentTap}`,
      );
    if (automationId) query = query.eq("automation_id", automationId);
    const { data: gates, error } = await query.returns<GateRow[]>();
    if (error) throw new Error(`Supabase: ${error.message}`);

    for (const gate of gates ?? []) {
      // Só mexe em quem tem o que fazer: um "Já segui" novo, ou um recente ainda sendo conferido.
      // Quem está parado não gera nenhuma operação no banco (com centenas de pessoas no portão, isso pesava).
      const seen = lastFromPerson.get(gate.commenter_id);
      const hasNewTap = Boolean(seen && seen.id !== gate.last_user_message_id);
      const lastTapAt = gate.last_user_message_at ? new Date(gate.last_user_message_at).getTime() : 0;
      const stillChecking = Boolean(gate.last_user_message_id) && now - lastTapAt <= GATE_CHECK_AFTER_TAP_MS;
      if (!hasNewTap && !stillChecking) continue;
      // Cada conferência de "segue?" é um pedido à Meta, e ela limita os pedidos por hora: nos 2 primeiros
      // minutos depois do toque confere a cada leitura do direct; depois, a cada 2 min.
      const sinceCheck = gate.last_checked_at ? now - new Date(gate.last_checked_at).getTime() : Infinity;
      if (!hasNewTap && sinceCheck < (now - lastTapAt <= GATE_QUICK_CHECK_MS ? 4_000 : GATE_SLOW_CHECK_INTERVAL)) continue;
      // A Meta pediu para esperar: nenhuma conferência nem envio até o prazo.
      if (Date.now() < metaPausedUntil) continue;

      // Trava a pessoa enquanto cuida dela: duas rodadas ao mesmo tempo nunca mandam a mesma mensagem.
      const fresh = await claimGate(gate.id);
      if (!fresh) continue;
      // Relê depois de travar: outra rodada pode ter acabado de mandar o lembrete ou o link.
      if (fresh.status !== "waiting_reply" && fresh.status !== "waiting_follow") {
        await db().from("follow_gates").update({ locked_until: null }).eq("id", gate.id);
        continue;
      }
      Object.assign(gate, fresh);
      try {
        gate.automations = await gateConfig(gate.automation_id);
        if (!gate.automations?.active) {
          await db().from("follow_gates").update({ locked_until: null }).eq("id", gate.id);
          continue;
        }
        const update: Record<string, unknown> = { locked_until: null };
        let lastMessageId = gate.last_user_message_id;
        let lastMessageAt = gate.last_user_message_at ? new Date(gate.last_user_message_at).getTime() : 0;

        const latest = lastFromPerson.get(gate.commenter_id);
        const latestAt = latest ? new Date(latest.createdTime).getTime() : 0;
        if (latest && latest.id !== gate.last_user_message_id && latestAt >= new Date(gate.created_at).getTime() - 60_000) {
          lastMessageId = latest.id;
          lastMessageAt = latestAt;
          update.last_user_message_id = latest.id;
          update.last_user_message_at = new Date(latestAt).toISOString();
        }

        // Sem "Já segui" ainda, ou o último foi há mais de 15 min: não confere nem manda nada.
        if (!lastMessageId || now - lastMessageAt > Math.min(MESSAGING_WINDOW, GATE_CHECK_AFTER_TAP_MS)) {
          await db().from("follow_gates").update(update).eq("id", gate.id);
          continue;
        }

        const follows = await getFollowStatus(token, gate.commenter_id);
        update.checks = gate.checks + 1;
        update.last_checked_at = new Date().toISOString();
        const vars = linkVars(gate.automations!, gate.commenter_username);

        if (follows) {
          const sent = await deliverLink(token, account.ig_user_id, gate.commenter_id, gate.automations!, vars);
          // A conversa está aberta (ela tocou no botão): a mensagem seguinte sai logo depois do link.
          if (gate.automations!.followup_text) {
            await sendFollowup(token, account.ig_user_id, gate.commenter_id, gate.automations!, vars);
            report.followups++;
          }
          Object.assign(update, {
            status: "delivered",
            delivered_at: new Date().toISOString(),
            delivered_message_id: sent.messageId,
            last_error: null,
          });
          report.gateDelivered++;
          // O comentário que abriu o portão passa a contar como direct enviado.
          await db()
            .from("automation_runs")
            .update({ dm_status: "sent", dm_message_id: sent.messageId, dm_error: null })
            .eq("automation_id", gate.automation_id)
            .eq("comment_id", gate.comment_id);
          await db().rpc("record_contact", {
            p_account_id: accountId,
            p_ig_scoped_id: gate.commenter_id,
            p_username: gate.commenter_username,
            p_automation_id: gate.automation_id,
            p_comment_text: null,
            p_dm_sent: true,
          });
        } else {
          update.status = "waiting_follow";
          // Um lembrete para cada resposta nova dela, nunca dois para a mesma.
          // Espera alguns segundos antes do lembrete: a Meta às vezes demora para registrar o "seguir".
          if (
            gate.automations!.nudge_text &&
            // Um lembrete só por pessoa: se tocar de novo sem seguir, não recebe outro (evita bloqueio por spam).
            !gate.nudged_message_id &&
            Date.now() - lastMessageAt > NUDGE_GRACE_MS
          ) {
            await sendMessage(token, account.ig_user_id, gate.commenter_id, renderTemplate(gate.automations!.nudge_text, vars), {
              buttons: [GATE_BUTTON],
            });
            update.nudged_message_id = lastMessageId;
            report.gateNudged++;
          }
        }
        await db().from("follow_gates").update(update).eq("id", gate.id);
      } catch (err) {
        noteRateLimit(err);
        await db().from("follow_gates").update({ last_error: errorMessage(err), locked_until: null }).eq("id", gate.id);
        report.errors.push({ automationId: gate.automation_id, error: `Portão @${gate.commenter_username}: ${errorMessage(err)}` });
      }
    }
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
      return await sendPrivateReplyMessage(token, igUserId, commentId, buttonTemplate(text, links), quick);
    } catch {
      // segue para texto
    }
  }
  const text = withLinksAsText(full, links, /\{\{\s*link\s*\}\}/i.test(a.dm_text));
  try {
    return await sendPrivateReply(token, igUserId, commentId, text, quick);
  } catch (err) {
    if (!quick) throw err;
    return sendPrivateReply(token, igUserId, commentId, text);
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
    } catch {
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
    } catch {
      return sendMessage(token, igUserId, recipientId, withLinksAsText(text, links, false));
    }
  }
  return sendMessage(token, igUserId, recipientId, text);
}

/** Link saiu pelo 1º direct: a mensagem seguinte espera a pessoa tocar na resposta rápida (ou responder). */
async function queueFollowup(automation: AutomationRow, comment: InstagramComment) {
  if (!automation.followup_text || !comment.fromId) return;
  await db()
    .from("followups")
    .upsert(
      {
        automation_id: automation.id,
        account_id: automation.account_id,
        commenter_id: comment.fromId,
        commenter_username: comment.username,
        status: "waiting_reply",
      },
      { onConflict: "automation_id,commenter_id", ignoreDuplicates: true },
    );
}

type FollowupRow = {
  id: string;
  automation_id: string;
  account_id: string;
  commenter_id: string;
  commenter_username: string | null;
  created_at: string;
  automations: (FollowupConfig & { active: boolean }) | null;
  accounts: { ig_user_id: string; status: string } | null;
};

/** Mensagens seguintes pendentes: quando a pessoa toca/responde no direct, manda a mensagem seguinte. */
async function runFollowups(
  report: EngineReport,
  tokens: Map<string, string>,
  automationId?: string,
  onlyAccountId?: string,
  cache: DirectCache = new Map(),
) {
  const now = Date.now();
  let query = db()
    .from("followups")
    .select(
      "id, automation_id, account_id, commenter_id, commenter_username, created_at, automations(link_url, buttons, followup_text, followup_buttons, followup_label, active), accounts(ig_user_id, status)",
    )
    .eq("status", "waiting_reply");
  if (automationId) query = query.eq("automation_id", automationId);
  if (onlyAccountId) query = query.eq("account_id", onlyAccountId);
  const { data, error } = await query.returns<FollowupRow[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);

  const byAccount = new Map<string, FollowupRow[]>();
  for (const f of data ?? []) {
    if (!f.accounts || f.accounts.status === "expired" || !f.automations?.active || !f.automations.followup_text) continue;
    byAccount.set(f.account_id, [...(byAccount.get(f.account_id) ?? []), f]);
  }

  for (const [accountId, items] of byAccount) {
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
    for (const f of items) {
      const repliedAt = lastFromPerson.get(f.commenter_id) ?? 0;
      // Só depois que ela tocou/respondeu (a Meta abre a conversa) e dentro de 24h.
      if (repliedAt < new Date(f.created_at).getTime() - 60_000 || now - repliedAt > MESSAGING_WINDOW) continue;
      const { data: claimed } = await db()
        .from("followups")
        .update({ locked_until: new Date(now + 30_000).toISOString() })
        .eq("id", f.id)
        .eq("status", "waiting_reply")
        .or(`locked_until.is.null,locked_until.lt.${new Date(now).toISOString()}`)
        .select("id");
      if (!claimed?.length) continue;
      try {
        await sendFollowup(token, account.ig_user_id, f.commenter_id, f.automations!, linkVars(f.automations!, f.commenter_username));
        await db().from("followups").update({ status: "sent", sent_at: new Date().toISOString(), locked_until: null, last_error: null }).eq("id", f.id);
        report.followups++;
      } catch (err) {
        await db().from("followups").update({ last_error: errorMessage(err), locked_until: null }).eq("id", f.id);
        report.errors.push({ automationId: f.automation_id, error: `Mensagem seguinte @${f.commenter_username}: ${errorMessage(err)}` });
      }
    }
  }
}

type FreshGate = Pick<GateRow, "status" | "last_user_message_id" | "last_user_message_at" | "nudged_message_id" | "checks">;

/** Trava a pessoa e devolve o estado atual dela (ou null se outra rodada já está cuidando). */
async function claimGate(gateId: string): Promise<FreshGate | null> {
  const now = new Date();
  const { data, error } = await db()
    .from("follow_gates")
    .update({ locked_until: new Date(now.getTime() + 30_000).toISOString() })
    .eq("id", gateId)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("status, last_user_message_id, last_user_message_at, nudged_message_id, checks")
    .returns<FreshGate[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data?.[0] ?? null;
}

/** Quantas respostas privadas a conta ainda pode mandar agora (janela móvel de 1 hora). */
async function privateReplyBudget(accountId: string): Promise<number> {
  const { count, error } = await db()
    .from("automation_runs")
    .select("id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .in("dm_status", ["sent", "gated", "failed"])
    .gt("updated_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if (error) throw new Error(`Supabase: ${error.message}`);
  return Math.max(0, Math.min(MAX_DMS_PER_ACCOUNT_PER_RUN, MAX_PRIVATE_REPLIES_PER_HOUR - (count ?? 0)));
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
  cache: DirectCache = new Map(),
) {
  const byAccount = new Map<string, AutomationRow[]>();
  for (const a of automations) {
    if (!a.accounts || a.accounts.status === "expired") continue;
    byAccount.set(a.account_id, [...(byAccount.get(a.account_id) ?? []), a]);
  }

  for (const [accountId, flows] of byAccount) {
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
    for (const conversation of conversations) {
      for (const message of conversation.messages) {
        if (!message.storyReply || !message.fromId || message.fromId === account.ig_user_id) continue;
        // A Meta pediu para esperar: não reserva nem tenta enviar agora; a resposta fica para a próxima rodada.
        if (Date.now() < metaPausedUntil) continue;
        const sentAt = new Date(message.createdTime).getTime();
        if (!sentAt || Date.now() - sentAt > MESSAGING_WINDOW) continue;

        // Primeiro fluxo que serve: os com palavra-chave têm prioridade sobre o "qualquer resposta".
        const ordered = [...flows].sort((a, b) => Number(a.keywords.length === 0) - Number(b.keywords.length === 0));
        for (const flow of ordered) {
          if (sentAt < new Date(flow.starts_at).getTime()) continue;
          const keyword = flow.keywords.length === 0 ? "(qualquer resposta)" : findKeyword(message.text ?? "", flow.keywords);
          if (!keyword) continue;

          // Reserva a mensagem: duas rodadas nunca respondem a mesma resposta.
          const { data: claimed, error } = await db()
            .from("automation_runs")
            .upsert(
              {
                automation_id: flow.id,
                account_id: flow.account_id,
                comment_id: message.id,
                media_id: flow.media_id,
                commenter_id: message.fromId,
                commenter_username: message.fromUsername,
                comment_text: message.text ?? "(resposta ao story)",
                commented_at: message.createdTime,
                keyword,
              },
              { onConflict: "comment_id", ignoreDuplicates: true },
            )
            .select("id");
          if (error) throw new Error(`Supabase: ${error.message}`);
          const runId = claimed?.[0]?.id as string | undefined;
          if (!runId) break;
          const finish = (fields: Record<string, unknown>) => db().from("automation_runs").update(fields).eq("id", runId);
          report.matched++;

          const { count } = await db()
            .from("automation_runs")
            .select("id", { count: "exact", head: true })
            .eq("automation_id", flow.id)
            .eq("commenter_id", message.fromId)
            .eq("dm_status", "sent");
          const contact = (dmSent: boolean) =>
            db().rpc("record_contact", {
              p_account_id: accountId,
              p_ig_scoped_id: message.fromId,
              p_username: message.fromUsername,
              p_automation_id: flow.id,
              p_comment_text: message.text,
              p_dm_sent: dmSent,
            });
          if ((count ?? 0) > 0) {
            await finish({ dm_status: "skipped_duplicate", reply_status: "skipped" });
            await contact(false);
            report.duplicates++;
            break;
          }

          try {
            const vars = linkVars(flow, message.fromUsername);
            const sent = await deliverLink(token, account.ig_user_id, message.fromId, flow, vars);
            if (flow.followup_text) {
              await sendFollowup(token, account.ig_user_id, message.fromId, flow, vars);
              report.followups++;
            }
            await finish({ dm_status: "sent", dm_message_id: sent.messageId, dm_error: null, reply_status: "skipped" });
            await contact(true);
            report.sent++;
          } catch (err) {
            if (noteRateLimit(err)) {
              // Limite de pedidos da Meta: solta a reserva para tentar de novo quando liberar, em vez de dar como falha.
              await db().from("automation_runs").delete().eq("id", runId);
              report.errors.push({ automationId: flow.id, error: `Story @${message.fromUsername}: a Meta pediu para esperar; será reenviado.` });
            } else {
              await finish({ dm_status: "failed", dm_error: errorMessage(err), reply_status: "skipped" });
              await contact(false);
              report.failed++;
            }
          }
          break;
        }
      }
    }
  }
}

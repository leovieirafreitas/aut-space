import "server-only";
import { db } from "./db";
import { decryptSecret } from "./crypto";
import {
  FOLLOWUP_COLUMNS,
  GATE_COLUMNS,
  GATE_TEXT_COLUMNS,
  STORY_TEMPLATE,
  TEXT_COLUMNS,
  WAITING,
  applyMetaPause,
  attendFollowup,
  attendGate,
  attendStoryReply,
  enqueue,
  isGateTap,
  matching,
  metaPace,
  newReport,
  noteRateLimit,
  pauseWasSaved,
  processComment,
  type AutomationRow,
  type EngineReport,
  type FollowupRow,
  type GateRow,
  type MatchedComment,
} from "./engine";
import { getCommentMediaId, getFollowStatus, getPersonUsername } from "./instagram";
import { inLane, personLane, withSlot } from "./lanes";
import { findKeyword } from "./matching";
import { noticeArrived } from "./notified";
import type { CommentNotice, MessageNotice, Notice } from "./webhook";

/*
  Atendimento na hora: a Meta avisa um comentário ou um direct, e a pessoa é respondida em segundos.
  As regras são as do motor (engine.ts); aqui só se descobre qual fluxo cuida de cada aviso.
  Quando a Meta pede para esperar, o comentário vai para a fila e o toque em "Já segui" fica registrado, os dois no
  banco. Se algo falhar, a leitura encontra o mesmo comentário ou a mesma mensagem e atende. Quem impede sair em dobro
  é o banco.
*/

type InstantAccount = NonNullable<AutomationRow["accounts"]> & { access_token_enc: string };
type InstantFlow = AutomationRow & { media_type: string | null; accounts: InstantAccount };
type InstantGate = GateRow & { accounts: InstantAccount };
type InstantFollowup = FollowupRow & { accounts: InstantAccount };

const ACCOUNT_COLUMNS =
  "accounts!inner(id, ig_user_id, username, status, access_token_enc, meta_paused_until, meta_pause_level)";
const FLOW_COLUMNS = `id, account_id, media_id, media_type, template, keywords, starts_at, last_polled_at, created_at, ${TEXT_COLUMNS}, ${ACCOUNT_COLUMNS}`;

/** Quantos comentários do mesmo aviso são procurados numa consulta só. */
const COMMENTS_PER_QUERY = 50;
/**
 * Tocou em "Já segui" e ainda não segue: confere de novo depois de 3, 6 e 10 segundos, porque a Meta demora um pouco
 * para registrar. Daí em diante quem confere é a leitura (por até 15 min).
 */
const LOOK_AGAIN_MS = [3_000, 3_000, 4_000];
/** O último toque de cada pessoa. Se ela tocar de novo, só o toque mais novo continua conferindo. */
const latestTap = new Map<string, string>();

/** Contas sem mensagens nesta hora: até o instante marcado, os comentários vão direto para a fila, sem perguntar nada à Meta. */
const fullUntil = new Map<string, number>();

/** Foto de um carrossel → o post dela. O aviso traz o ID da foto, e o fluxo guarda o do post. */
const postOfPhoto = new Map<string, string>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** Atende tudo que veio num aviso da Meta. Nunca lança erro: um problema numa pessoa não atrapalha as outras. */
export async function attendNotices(notices: Notice[], receivedAt: number): Promise<void> {
  const comments = new Map<string, CommentNotice[]>();
  const work: Promise<void>[] = [];
  for (const notice of notices) {
    noticeArrived(notice.igUserId, notice.kind);
    if (notice.kind === "message") work.push(guard("direct", () => attendMessage(notice, receivedAt)));
    else comments.set(notice.igUserId, [...(comments.get(notice.igUserId) ?? []), notice]);
  }
  for (const [igUserId, list] of comments) {
    for (let i = 0; i < list.length; i += COMMENTS_PER_QUERY) {
      const some = list.slice(i, i + COMMENTS_PER_QUERY);
      work.push(guard("comentários", () => attendComments(igUserId, some, receivedAt)));
    }
  }
  await Promise.all(work);
  // Se a Meta pediu para esperar, o servidor só pode desligar depois que isso estiver no banco.
  await pauseWasSaved();
}

async function guard(what: string, work: () => Promise<void>) {
  try {
    await work();
  } catch (err) {
    noteRateLimit(err);
    console.error(`[na hora] ${what}: fica para a leitura.`, err instanceof Error ? err.message : err);
  }
}

async function rows<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []) as T[];
}

/* ---------- Comentários ---------- */

async function attendComments(igUserId: string, notices: CommentNotice[], receivedAt: number) {
  const mediaIds = [...new Set(notices.flatMap((n) => n.mediaIds))];
  // Num carrossel, o aviso traz o ID da foto e o fluxo guarda o do carrossel: os de carrossel vêm sempre.
  const flows = await rows<InstantFlow>(
    db()
      .from("automations")
      .select(FLOW_COLUMNS)
      .eq("active", true)
      .eq("accounts.ig_user_id", igUserId)
      .neq("template", STORY_TEMPLATE)
      .or(`media_id.in.(${mediaIds.join(",")}),media_type.eq.CAROUSEL_ALBUM,media_type.is.null`)
      .order("created_at"),
  );
  const account = flows[0]?.accounts;
  if (!account || account.status === "expired") return;
  applyMetaPause([account]);
  const token = decryptSecret(account.access_token_enc);
  await Promise.all(notices.map((n) => guard("comentário", () => attendComment(n, flows, token, receivedAt))));
}

async function attendComment(notice: CommentNotice, flows: InstantFlow[], token: string, receivedAt: number) {
  const comment = {
    id: notice.commentId,
    text: notice.text,
    timestamp: new Date(notice.at).toISOString(),
    fromId: notice.fromId,
    username: notice.username,
  };
  const matches = flows
    .filter((flow) => new Date(flow.starts_at).getTime() <= notice.at)
    .flatMap((flow) => matching(flow, [comment]).map((match) => ({ ...match, flow })));
  const match = matches.find(({ flow }) => notice.mediaIds.includes(flow.media_id)) ?? (await albumMatch(notice, matches, token));
  if (!match) return;

  // A Meta pediu para esperar, ou falta pouco para isso: vai para a fila, que é atendida aos poucos.
  const queued = async () => {
    const pace = metaPace();
    if (pace !== "parado" && pace !== "essencial" && Date.now() >= (fullUntil.get(notice.igUserId) ?? 0)) return false;
    await enqueue([match], pace === "parado" ? WAITING.meta : WAITING.turn);
    return true;
  };
  if (await queued()) return;
  const outcome = await inLane(personLane(notice.igUserId, notice.fromId), () =>
    // Num pico, a Meta pode ter mandado parar enquanto este esperava a vez: confere de novo antes de falar com ela.
    withSlot(async () => ((await queued()) ? null : processComment({ ...match, token, igUserId: notice.igUserId, instant: true }))),
  );
  if (outcome === null) return;
  if (outcome === "deferred") fullUntil.set(notice.igUserId, Date.now() + 60_000);
  console.log(`[na hora] comentário: ${outcome} em ${seconds(Date.now() - receivedAt)} (o aviso levou ${seconds(receivedAt - notice.at)})`);
}

/** O comentário foi na foto de um carrossel? Descobre de que post ela é (pergunta à Meta uma vez por foto). */
async function albumMatch(notice: CommentNotice, matches: (MatchedComment & { flow: InstantFlow })[], token: string) {
  const albums = matches.filter(({ flow }) => flow.media_type === "CAROUSEL_ALBUM" || flow.media_type === null);
  if (albums.length === 0) return undefined;
  const photoId = notice.mediaIds[0];
  if (!postOfPhoto.has(photoId)) {
    // Sem poder perguntar agora, este comentário fica para a leitura.
    const postId = await withSlot(async () => (metaPace() === "parado" ? null : getCommentMediaId(token, notice.commentId)));
    if (postId) postOfPhoto.set(photoId, postId);
  }
  return albums.find(({ flow }) => flow.media_id === postOfPhoto.get(photoId));
}

/* ---------- Direct ---------- */

async function attendMessage(notice: MessageNotice, receivedAt: number) {
  const lane = personLane(notice.igUserId, notice.fromId);
  // A pessoa tem uma fila: se o comentário dela ainda está sendo respondido, a mensagem espera ele terminar.
  const turn = <T>(work: () => Promise<T>) => inLane(lane, () => withSlot(work, { first: true }));
  const tapped = isGateTap(notice.text);
  if (tapped) latestTap.set(lane, notice.messageId);

  const report = newReport();
  try {
    let waiting = await turn(() => answerMessage(notice, tapped, report));
    for (const wait of LOOK_AGAIN_MS) {
      if (waiting.length === 0) break;
      await sleep(wait);
      if (latestTap.get(lane) !== notice.messageId) break;
      const gates = waiting;
      waiting = await turn(() => attendGates(gates, notice, report));
    }
  } finally {
    if (latestTap.get(lane) === notice.messageId) latestTap.delete(lane);
    if (report.errors.length > 0) console.error("[na hora] direct com problemas:", report.errors);
    const sent = report.gateDelivered + report.sent;
    if (sent + report.gateNudged + report.followups > 0) {
      console.log(
        `[na hora] direct: ${sent} link, ${report.gateNudged} lembrete, ${report.followups} mensagem seguinte em ${seconds(Date.now() - receivedAt)} (o aviso levou ${seconds(receivedAt - notice.at)})`,
      );
    }
  }
}

/** Faz o que a mensagem pede. Devolve os portões de quem tocou em "Já segui" e ainda não segue. */
async function answerMessage(notice: MessageNotice, tapped: boolean, report: EngineReport): Promise<InstantGate[]> {
  // Uma mensagem qualquer (a maioria) custa uma consulta vazia.
  const [gates, followups, stories] = await Promise.all([
    tapped
      ? rows<InstantGate>(
          db()
            .from("follow_gates")
            .select(`${GATE_COLUMNS}, automations!inner(${GATE_TEXT_COLUMNS}), ${ACCOUNT_COLUMNS}`)
            .eq("commenter_id", notice.fromId)
            .eq("accounts.ig_user_id", notice.igUserId)
            .eq("automations.active", true)
            .in("status", ["waiting_reply", "waiting_follow"]),
        )
      : [],
    rows<InstantFollowup>(
      db()
        .from("followups")
        .select(`${FOLLOWUP_COLUMNS}, ${ACCOUNT_COLUMNS}`)
        .eq("commenter_id", notice.fromId)
        .eq("accounts.ig_user_id", notice.igUserId)
        .eq("status", "waiting_reply"),
    ),
    notice.storyReply
      ? rows<InstantFlow>(
          db()
            .from("automations")
            .select(FLOW_COLUMNS)
            .eq("active", true)
            .eq("accounts.ig_user_id", notice.igUserId)
            .eq("template", STORY_TEMPLATE)
            .order("created_at"),
        )
      : [],
  ]);

  const account = (gates[0] ?? followups[0] ?? stories[0])?.accounts;
  if (!account || account.status === "expired") return [];
  applyMetaPause([account]);
  // A Meta pediu para esperar: só registra o toque. O resto a leitura do direct encontra quando ela liberar.
  if (metaPace() === "parado") {
    await attendGates(gates, notice, report);
    return [];
  }
  const token = decryptSecret(account.access_token_enc);
  const createdTime = new Date(notice.at).toISOString();

  // Resposta a story sem a palavra de nenhum fluxo: nem pergunta à Meta quem é.
  if (stories.some((flow) => flow.keywords.length === 0 || findKeyword(notice.text ?? "", flow.keywords))) {
    const fromUsername = await getPersonUsername(token, notice.fromId).catch(() => null);
    const message = { id: notice.messageId, createdTime, fromId: notice.fromId, fromUsername, text: notice.text };
    await attendStoryReply({ message, flows: stories, igUserId: notice.igUserId, token, report });
  }
  const waiting = await attendGates(gates, notice, report);
  for (const row of followups) {
    await attendFollowup({ row, igUserId: notice.igUserId, token, repliedAt: notice.at, report });
  }
  return waiting;
}

/** Confere se a pessoa segue e cuida dos portões dela. Devolve os que ainda esperam ela seguir. */
async function attendGates(gates: InstantGate[], notice: MessageNotice, report: EngineReport): Promise<InstantGate[]> {
  if (gates.length === 0) return [];
  const token = decryptSecret(gates[0].accounts.access_token_enc);
  // Pergunta à Meta ao mesmo tempo em que trava a pessoa no banco. O erro, se houver, é tratado no attendGate.
  const follows = metaPace() === "parado" ? undefined : getFollowStatus(token, notice.fromId);
  follows?.catch(() => {});
  const tap = { id: notice.messageId, createdTime: new Date(notice.at).toISOString() };
  const waiting: InstantGate[] = [];
  for (const gate of gates) {
    const texts = async () => gate.automations;
    const state = await attendGate({ gate, igUserId: notice.igUserId, token, tap, texts, follows, report });
    if (state === "waiting") waiting.push(gate);
  }
  return waiting;
}

import "server-only";
import { createHmac } from "node:crypto";
import { env } from "./env";
import { safeEqual, sign } from "./crypto";

/*
  Avisos na hora (webhook do Instagram): confere se o aviso veio mesmo da Meta e separa o que interessa.
  Aqui não se fala com o banco nem com a Meta. Quem atende as pessoas é o instant.ts.

  Endereço cadastrado na Meta: APP_URL/api/webhooks/instagram, com os campos "comments" e "messages".
*/

/** Senha que a Meta manda ao cadastrar o endereço. Sai do SESSION_SECRET: não é mais uma variável para configurar. */
export const webhookVerifyToken = () => sign("webhook:instagram");

/**
 * Assinatura do aviso (X-Hub-Signature-256): HMAC-SHA256 dos bytes recebidos, com a chave secreta do app da Meta.
 * Precisa ser sobre os bytes originais: refazer o JSON muda a assinatura.
 */
export function signatureIsValid(raw: Buffer, header: string | null): boolean {
  if (!header) return false;
  return safeEqual(header, `sha256=${createHmac("sha256", env.metaAppSecret).update(raw).digest("hex")}`);
}

/** Comentário novo num post da conta. */
export type CommentNotice = {
  kind: "comment";
  igUserId: string;
  commentId: string;
  /** O post do comentário e, num post turbinado, também o post original. */
  mediaIds: string[];
  text: string;
  fromId: string;
  username: string | null;
  /** Quando a Meta mandou o aviso (o aviso não traz a hora do comentário). */
  at: number;
};

/** Mensagem que uma pessoa mandou no direct (inclusive o toque num botão). */
export type MessageNotice = {
  kind: "message";
  igUserId: string;
  messageId: string;
  fromId: string;
  text: string | null;
  /** A pessoa respondeu um story da conta. */
  storyReply: boolean;
  at: number;
};

export type Notice = CommentNotice | MessageNotice;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);
const text = (value: unknown) => (typeof value === "string" ? value : null);

/** ID do Instagram: só números (vai dentro das consultas ao banco e dos endereços da Meta). */
function id(value: unknown): string | null {
  const digits = typeof value === "string" || typeof value === "number" ? String(value) : "";
  return /^\d{1,32}$/.test(digits) ? digits : null;
}

/** Hora do aviso em ms. A Meta manda ora em segundos, ora em milissegundos. Nunca no futuro. */
function time(value: unknown, now: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return now;
  return Math.min(now, n > 1e12 ? n : n * 1000);
}

/** Separa os comentários e as mensagens de um aviso. O que não serve (ex.: mensagem da própria conta) fica de fora. */
export function readNotices(body: unknown, now = Date.now()): Notice[] {
  const notices: Notice[] = [];
  const add = (notice: Notice | null) => {
    if (notice) notices.push(notice);
  };
  for (const root of Array.isArray(body) ? objects(body) : objects([body])) {
    if (root.object !== "instagram") continue;
    for (const entry of objects(root.entry)) {
      const igUserId = id(entry.id);
      if (!igUserId) continue;
      const at = time(entry.time, now);
      for (const event of objects(entry.messaging)) add(readMessage(event, igUserId, at, now));
      // O teste do painel da Meta manda as mensagens neste formato também.
      for (const change of [...objects(entry.changes), ...(entry.field ? [entry] : [])]) {
        if (!isObject(change.value)) continue;
        if (change.field === "comments") add(readComment(change.value, igUserId, at));
        else if (change.field === "messages") add(readMessage(change.value, igUserId, at, now));
      }
    }
  }
  return notices;
}

function readComment(value: Json, igUserId: string, at: number): CommentNotice | null {
  const media = isObject(value.media) ? value.media : {};
  const from = isObject(value.from) ? value.from : {};
  const commentId = id(value.comment_id) ?? id(value.id);
  const fromId = id(from.id);
  // A documentação da Meta mostra o post original ora dentro de "media", ora fora.
  const mediaIds = [id(media.id), id(media.original_media_id) ?? id(value.original_media_id)].filter((m) => m !== null);
  // Sem quem comentou ou sem o post não dá para atender daqui: fica para a leitura, que pergunta à Meta.
  if (!commentId || !fromId || mediaIds.length === 0) return null;
  // A resposta pública da própria conta também gera aviso.
  if (fromId === igUserId) return null;
  // Resposta dentro de outro comentário: o motor só atende comentário direto no post.
  const parentId = id(value.parent_id);
  if (parentId && !mediaIds.includes(parentId)) return null;
  return { kind: "comment", igUserId, commentId, mediaIds, text: text(value.text) ?? "", fromId, username: text(from.username), at };
}

function readMessage(event: Json, igUserId: string, entryAt: number, now: number): MessageNotice | null {
  const message = isObject(event.message) ? event.message : null;
  const fromId = id(isObject(event.sender) ? event.sender.id : null);
  // Leituras, reações e afins não trazem mensagem.
  if (!message || !fromId) return null;
  // As mensagens que a própria conta manda voltam como aviso ("eco").
  if (fromId === igUserId || message.is_echo || message.is_self || message.is_deleted || message.is_unsupported) return null;
  const messageId = text(message.mid);
  if (!messageId) return null;
  const quickReply = isObject(message.quick_reply) ? text(message.quick_reply.payload) : null;
  return {
    kind: "message",
    igUserId,
    messageId,
    fromId,
    text: text(message.text) ?? quickReply,
    storyReply: isObject(message.reply_to) && isObject(message.reply_to.story),
    at: event.timestamp == null ? entryAt : time(event.timestamp, now),
  };
}

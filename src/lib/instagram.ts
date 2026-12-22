import "server-only";
import { env, instagramRedirectUri } from "./env";

/** Corta um texto em até `max` unidades sem partir um emoji no meio (um emoji partido vira texto inválido e é recusado). */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  for (const char of text) {
    if (out.length + char.length > max) break;
    out += char;
  }
  return out;
}

/*
  Cliente da API do Instagram com login unificado (Instagram API with Unified Login).
  É o modelo da Meta para apps novos: Login do Facebook para Empresas com uma configuração (config_id),
  token de usuário do sistema da empresa (BISU, pode não vencer) e chamadas em graph.facebook.com.
  A pessoa pode entrar com Instagram ou Facebook e não precisa de Página do Facebook.
  Sem SDK de terceiros: fetch direto nos endpoints oficiais.
  Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started
*/

/** Permissões que a configuração de login precisa ter. Quem decide é o config_id no painel da Meta. */
export const INSTAGRAM_PERMISSIONS = [
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  "instagram_manage_messages",
  "instagram_manage_insights",
] as const;

export type InstagramPermission = (typeof INSTAGRAM_PERMISSIONS)[number];

const GRAPH_URL = "https://graph.facebook.com";

/** Erro devolvido pela Graph API. */
export class InstagramApiError extends Error {
  name = "InstagramApiError";
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
    readonly subcode?: number,
    readonly type?: string,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

/**
 * Medidor que a Meta manda em cada resposta (cabeçalhos x-app-usage e x-business-use-case-usage): quanto do limite
 * de pedidos já foi gasto (0 a 100%) e, se bloqueou, em quantos minutos libera. São limites separados: ler comentários
 * e conversas gasta um, conferir quem segue gasta outro. Por isso guarda o último valor de cada um; o motor olha o
 * pior deles para desacelerar antes de ser bloqueado.
 */
export type MetaUsage = { pct: number; blockedUntil: number };
type UsageReading = MetaUsage & { at: number };
/** Em globalThis: o Next carrega uma cópia deste arquivo para as rotas e outra para as páginas, e o medidor é um só. */
const store = globalThis as typeof globalThis & { __autSpaceUsage?: Map<string, UsageReading> };
const usageByLimit = (store.__autSpaceUsage ??= new Map<string, UsageReading>());
/** Depois disso, o valor já não diz nada: o limite é por hora. */
const USAGE_TTL_MS = 15 * 60_000;

export function getMetaUsage(): MetaUsage {
  let pct = 0;
  let blockedUntil = 0;
  for (const usage of usageByLimit.values()) {
    if (Date.now() - usage.at < USAGE_TTL_MS) pct = Math.max(pct, usage.pct);
    blockedUntil = Math.max(blockedUntil, usage.blockedUntil);
  }
  return { pct, blockedUntil };
}

type UsageHeader = {
  type?: string;
  call_count?: number;
  total_cputime?: number;
  total_time?: number;
  estimated_time_to_regain_access?: number;
};

function trackUsage(res: Response) {
  const save = (limit: string, u: UsageHeader) =>
    usageByLimit.set(limit, {
      pct: Math.max(u.call_count ?? 0, u.total_cputime ?? 0, u.total_time ?? 0),
      blockedUntil: u.estimated_time_to_regain_access ? Date.now() + u.estimated_time_to_regain_access * 60_000 : 0,
      at: Date.now(),
    });
  try {
    const app = res.headers.get("x-app-usage");
    if (app) save("app", JSON.parse(app) as UsageHeader);
    const business = res.headers.get("x-business-use-case-usage");
    if (business) {
      for (const [id, list] of Object.entries(JSON.parse(business) as Record<string, UsageHeader[]>)) {
        for (const usage of list) save(`${id} ${usage.type}`, usage);
      }
    }
  } catch {
    // cabeçalho em formato desconhecido: fica o último valor
  }
}

async function readJson(res: Response, step: string): Promise<Json> {
  trackUsage(res);
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text) as Json;
  } catch {
    // resposta não é JSON
  }

  // { error: { message, type, code, error_subcode, fbtrace_id } }
  const graphError = json?.error as Json | undefined;
  if (graphError && typeof graphError === "object") {
    throw new InstagramApiError(
      `${step}: ${String(graphError.message ?? "erro desconhecido")}`,
      res.status,
      Number(graphError.code) || undefined,
      Number(graphError.error_subcode) || undefined,
      typeof graphError.type === "string" ? graphError.type : undefined,
    );
  }
  if (!res.ok || !json) {
    throw new InstagramApiError(`${step}: HTTP ${res.status}`, res.status);
  }
  return json;
}

function graphUrl(path: string, params: Record<string, string> = {}) {
  const url = new URL(`${GRAPH_URL}/${env.graphVersion}/${path.replace(/^\//, "")}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

/**
 * Quanto esperar por uma resposta da Meta. Sem limite, uma chamada travada seguraria a fila da pessoa por 5 minutos.
 * Vale para leituras e mensagens; publicar um post fica de fora, porque pode demorar e não pode ser repetido.
 */
const READ_TIMEOUT_MS = 30_000;
const SEND_TIMEOUT_MS = 30_000;

/** Chamada GET autenticada na Graph API. */
export async function graphGet(path: string, token: string, params: Record<string, string> = {}): Promise<Json> {
  const res = await fetch(graphUrl(path, params), {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  return readJson(res, `GET /${path}`);
}

/** Chamada POST autenticada na Graph API, com corpo JSON. */
export async function graphPost(
  path: string,
  token: string,
  body: Record<string, unknown>,
  options: { timeoutMs?: number } = {},
): Promise<Json> {
  const res = await fetch(graphUrl(path), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined,
  });
  return readJson(res, `POST /${path}`);
}

/** Chamada DELETE autenticada na Graph API. */
async function graphDelete(path: string, token: string): Promise<Json> {
  const res = await fetch(graphUrl(path), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  return readJson(res, `DELETE /${path}`);
}

/** 1. URL para onde mandamos a pessoa entrar (Instagram ou Facebook) e escolher as contas. */
export function buildAuthorizeUrl({ state }: { state: string }): string {
  const url = new URL(`https://www.facebook.com/${env.graphVersion}/dialog/oauth`);
  url.searchParams.set("client_id", env.metaAppId);
  url.searchParams.set("config_id", env.metaLoginConfigId);
  url.searchParams.set("redirect_uri", instagramRedirectUri());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  // Mostra as opções "Entrar com Instagram" e "Entrar com Facebook" e pede login de novo.
  url.searchParams.set("prompt", "login");
  return url.toString();
}

/** 2. Troca o código pelo token de usuário do sistema da empresa (BISU). Só no servidor: usa o App Secret. */
export async function exchangeCodeForToken(code: string): Promise<{ accessToken: string }> {
  const url = graphUrl("oauth/access_token", {
    client_id: env.metaAppId,
    client_secret: env.metaAppSecret,
    redirect_uri: instagramRedirectUri(),
    code: code.replace(/#_$/, ""),
  });
  const res = await fetch(url, { cache: "no-store" });
  const json = await readJson(res, "Troca do código");
  if (typeof json.access_token !== "string") {
    throw new InstagramApiError("Troca do código: resposta sem access_token", res.status);
  }
  return { accessToken: json.access_token };
}

export type TokenInfo = {
  isValid: boolean;
  /** null quando o token não vence (expires_at = 0). */
  expiresAt: Date | null;
  scopes: string[];
  type: string | null;
};

/** 3. Inspeciona o token: se vale, quando vence e quais permissões foram concedidas. */
export async function inspectToken(token: string): Promise<TokenInfo> {
  const url = graphUrl("debug_token", {
    input_token: token,
    access_token: `${env.metaAppId}|${env.metaAppSecret}`,
  });
  const res = await fetch(url, { cache: "no-store" });
  const json = await readJson(res, "Inspeção do token");
  const data = (json.data ?? {}) as Json;
  const expiresAt = Number(data.expires_at) || 0;
  return {
    isValid: data.is_valid === true,
    expiresAt: expiresAt > 0 ? new Date(expiresAt * 1000) : null,
    scopes: Array.isArray(data.scopes) ? data.scopes.map(String) : [],
    type: typeof data.type === "string" ? data.type : null,
  };
}

/** 4. Portfólio empresarial de quem conectou. Com token BISU, /me é o usuário do sistema da integração. */
export async function getClientBusinessId(token: string): Promise<string | null> {
  const json = await graphGet("me", token, { fields: "client_business_id" });
  return json.client_business_id != null ? String(json.client_business_id) : null;
}

/** 5. Contas profissionais do Instagram que a pessoa escolheu compartilhar no login. */
export async function getAssignedInstagramAccounts(token: string): Promise<{ id: string; username: string | null }[]> {
  const json = await graphGet("me/assigned_instagram_accounts", token, { fields: "id,username" });
  const data = Array.isArray(json.data) ? (json.data as Json[]) : [];
  return data
    .filter((item) => item.id != null)
    .map((item) => ({ id: String(item.id), username: typeof item.username === "string" ? item.username : null }));
}

export type InstagramProfile = {
  /** ID da conta profissional do Instagram. Vai nos caminhos /{ig-id}/media, /{ig-id}/messages… */
  igUserId: string;
  username: string;
  name: string | null;
  profilePictureUrl: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
};

const PROFILE_FIELDS = "id,username,name,profile_picture_url,followers_count,follows_count,media_count";

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return value == null || Number.isNaN(n) ? null : n;
}

export type InstagramMedia = {
  id: string;
  caption: string | null;
  mediaType: string | null;
  productType: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string | null;
  timestamp: string | null;
  commentsCount: number | null;
  likeCount: number | null;
};

const MEDIA_FIELDS =
  "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count";

const str = (value: unknown) => (typeof value === "string" ? value : null);

function toMedia(item: Json): InstagramMedia {
  return {
    id: String(item.id),
    caption: str(item.caption),
    mediaType: str(item.media_type),
    productType: str(item.media_product_type),
    mediaUrl: str(item.media_url),
    thumbnailUrl: str(item.thumbnail_url),
    permalink: str(item.permalink),
    timestamp: str(item.timestamp),
    commentsCount: numberOrNull(item.comments_count),
    likeCount: numberOrNull(item.like_count),
  };
}

/** Posts mais recentes da conta (do mais novo para o mais velho). */
export async function listMedia(token: string, igUserId: string, limit = 24): Promise<InstagramMedia[]> {
  return (await listMediaPage(token, igUserId, limit)).media;
}

/** Uma página de posts, com o cursor da próxima. */
export async function listMediaPage(
  token: string,
  igUserId: string,
  limit = 24,
  after?: string,
): Promise<{ media: InstagramMedia[]; next: string | null }> {
  const params: Record<string, string> = { fields: MEDIA_FIELDS, limit: String(limit) };
  if (after) params.after = after;
  const json = await graphGet(`${igUserId}/media`, token, params);
  const paging = (json.paging ?? {}) as Json;
  const cursors = (paging.cursors ?? {}) as Json;
  return {
    media: (Array.isArray(json.data) ? (json.data as Json[]) : []).map(toMedia),
    next: paging.next && typeof cursors.after === "string" ? cursors.after : null,
  };
}

/** Um post específico. */
export async function getMedia(token: string, mediaId: string): Promise<InstagramMedia> {
  return toMedia(await graphGet(mediaId, token, { fields: MEDIA_FIELDS }));
}

export type InstagramComment = {
  id: string;
  text: string;
  timestamp: string;
  /** IGSID de quem comentou. */
  fromId: string | null;
  username: string | null;
};

/**
 * Uma página de comentários de primeiro nível, do mais novo para o mais velho (50 por página).
 * A Meta não deixa filtrar por data: quem chama decide até onde paginar.
 */
export async function listComments(
  token: string,
  mediaId: string,
  after?: string,
): Promise<{ comments: InstagramComment[]; next: string | null }> {
  const params: Record<string, string> = { fields: "id,text,timestamp,username,from{id,username}", limit: "50" };
  if (after) params.after = after;
  const json = await graphGet(`${mediaId}/comments`, token, params);
  const data = Array.isArray(json.data) ? (json.data as Json[]) : [];
  const paging = (json.paging ?? {}) as Json;
  const cursors = (paging.cursors ?? {}) as Json;
  return {
    comments: data.map(toComment),
    next: paging.next && typeof cursors.after === "string" ? cursors.after : null,
  };
}

function toComment(item: Json): InstagramComment {
  const from = (item.from ?? {}) as Json;
  return {
    id: String(item.id),
    text: str(item.text) ?? "",
    timestamp: str(item.timestamp) ?? "",
    fromId: from.id != null ? String(from.id) : null,
    username: str(from.username) ?? str(item.username),
  };
}

export type RecentComments = {
  /** Comentários mais novos do post (do mais novo para o mais velho). */
  comments: InstagramComment[];
  /** O post tem mais comentários além destes. */
  more: boolean;
};

/**
 * Comentários mais novos dos posts mais recentes da conta, em UMA chamada (em vez de uma por post).
 * A Meta limita os pedidos por hora: com dezenas de fluxos, ler post por post estoura o limite.
 * Devolve um mapa: ID do post → os comentários mais novos dele.
 */
export async function listRecentCommentsByMedia(
  token: string,
  igUserId: string,
  mediaLimit = 50,
  commentsPerMedia = 10,
): Promise<Map<string, RecentComments>> {
  const json = await graphGet(`${igUserId}/media`, token, {
    fields: `id,comments.limit(${commentsPerMedia}){id,text,timestamp,username,from{id,username}}`,
    limit: String(mediaLimit),
  });
  const result = new Map<string, RecentComments>();
  for (const media of Array.isArray(json.data) ? (json.data as Json[]) : []) {
    const edge = (media.comments ?? {}) as Json;
    const data = Array.isArray(edge.data) ? (edge.data as Json[]) : [];
    result.set(String(media.id), {
      comments: data.map(toComment),
      more: Boolean((edge.paging as Json | undefined)?.next),
    });
  }
  return result;
}

/** Botões de resposta rápida (a Meta aceita até 13, com até 20 caracteres cada). */
function quickReplies(titles?: string[]) {
  return titles?.length
    ? { quick_replies: titles.slice(0, 13).map((title) => ({ content_type: "text", title: cutText(title, 20), payload: title })) }
    : {};
}

export type LinkButton = { title: string; url: string };

/** Mensagem com até 3 botões que abrem links (button template da Meta). */
export function buttonTemplate(text: string, links: LinkButton[]) {
  return {
    attachment: {
      type: "template",
      payload: {
        template_type: "button",
        text: cutText(text, 640),
        buttons: links.slice(0, 3).map((l) => ({ type: "web_url", url: l.url, title: cutText(l.title, 20) })),
      },
    },
  };
}

/**
 * Resposta privada: manda um direct para quem comentou.
 * Regras da Meta: uma por comentário, até 7 dias depois do comentário, 750 por hora por conta.
 * `message` é a mensagem pronta (texto, botões de link…); `buttons` vira resposta rápida.
 */
export async function sendPrivateReply(
  token: string,
  igUserId: string,
  commentId: string,
  message: Record<string, unknown>,
  buttons?: string[],
) {
  const json = await graphPost(
    `${igUserId}/messages`,
    token,
    { recipient: { comment_id: commentId }, message: { ...message, ...quickReplies(buttons) } },
    { timeoutMs: SEND_TIMEOUT_MS },
  );
  return { messageId: json.message_id != null ? String(json.message_id) : null };
}

/**
 * Direct comum para uma pessoa (pelo IGSID). Só vale dentro das 24h depois da última mensagem dela.
 * Com `links`, manda um cartão com até 3 botões que abrem links; com `buttons`, respostas rápidas.
 */
export async function sendMessage(
  token: string,
  igUserId: string,
  recipientId: string,
  text: string,
  options: { buttons?: string[]; links?: LinkButton[] } = {},
) {
  const message = options.links?.length
    ? { ...buttonTemplate(text, options.links), ...quickReplies(options.buttons) }
    : { text, ...quickReplies(options.buttons) };
  const json = await graphPost(
    `${igUserId}/messages`,
    token,
    { recipient: { id: recipientId }, message },
    { timeoutMs: SEND_TIMEOUT_MS },
  );
  return { messageId: json.message_id != null ? String(json.message_id) : null };
}

/** A pessoa (IGSID) segue a conta? null quando a Meta não informa. */
export async function getFollowStatus(token: string, igsid: string): Promise<boolean | null> {
  const json = await graphGet(igsid, token, { fields: "is_user_follow_business" });
  return typeof json.is_user_follow_business === "boolean" ? json.is_user_follow_business : null;
}

/** @ de uma pessoa que já falou com a conta no direct (IGSID). O aviso de mensagem só traz o ID. */
export async function getPersonUsername(token: string, igsid: string): Promise<string | null> {
  return str((await graphGet(igsid, token, { fields: "username" })).username);
}

/** Post de um comentário. Num carrossel, o aviso traz o ID da foto; aqui vem o do carrossel. */
export async function getCommentMediaId(token: string, commentId: string): Promise<string | null> {
  const media = (await graphGet(commentId, token, { fields: "media{id}" })).media as Json | undefined;
  return media?.id != null ? String(media.id) : null;
}

export type ConversationSummary = {
  id: string;
  updatedTime: string | null;
  participantIds: string[];
  /** Mensagens mais recentes (da mais nova para a mais velha), só id, data e autor. */
  messages: {
    id: string;
    createdTime: string;
    fromId: string | null;
    fromUsername: string | null;
    text: string | null;
    /** A mensagem é uma resposta a um story da conta. */
    storyReply: boolean;
  }[];
};

/**
 * Uma página de 25 conversas do direct, da mais nova para a mais antiga, com as últimas mensagens de cada uma.
 * Uma chamada por página: ler conversa por conversa (GET /{conversa}) estoura o limite de pedidos da Meta em minutos.
 */
export async function listConversations(
  token: string,
  igUserId: string,
  messagesPerConversation: number,
  after?: string,
): Promise<{ conversations: ConversationSummary[]; next: string | null }> {
  const json = await graphGet(`${igUserId}/conversations`, token, {
    platform: "instagram",
    fields: `id,updated_time,messages.limit(${messagesPerConversation}){id,created_time,from,message,story}`,
    limit: "25",
    ...(after ? { after } : {}),
  });
  const paging = (json.paging ?? {}) as Json;
  const cursors = (paging.cursors ?? {}) as Json;
  const conversations = (Array.isArray(json.data) ? (json.data as Json[]) : []).map((c) => {
    const participants = ((c.participants as Json | undefined)?.data ?? []) as Json[];
    const messages = ((c.messages as Json | undefined)?.data ?? []) as Json[];
    return {
      id: String(c.id),
      updatedTime: str(c.updated_time),
      participantIds: participants.map((p) => String(p.id)),
      messages: messages.map((m) => ({
        id: String(m.id),
        createdTime: str(m.created_time) ?? "",
        fromId: (m.from as Json | undefined)?.id != null ? String((m.from as Json).id) : null,
        fromUsername: str((m.from as Json | undefined)?.username),
        text: str(m.message),
        storyReply: Boolean((m.story as Json | undefined)?.reply_to),
      })),
    };
  });
  return { conversations, next: paging.next && typeof cursors.after === "string" ? cursors.after : null };
}

/** Conversas mais recentes do direct, só com o id e a data da última mensagem (chamada leve). */
export async function listConversationHeads(token: string, igUserId: string, limit = 20): Promise<{ id: string; updatedAt: number }[]> {
  const json = await graphGet(`${igUserId}/conversations`, token, {
    platform: "instagram",
    fields: "id,updated_time",
    limit: String(limit),
  });
  return (Array.isArray(json.data) ? (json.data as Json[]) : []).map((c) => ({
    id: String(c.id),
    updatedAt: new Date(str(c.updated_time) ?? 0).getTime() || 0,
  }));
}

/** Últimas mensagens de uma conversa (da mais nova para a mais velha). */
export async function getConversationMessages(token: string, conversationId: string): Promise<ConversationSummary> {
  const json = await graphGet(conversationId, token, {
    fields: "id,updated_time,messages.limit(5){id,created_time,from,message,story}",
  });
  const messages = ((json.messages as Json | undefined)?.data ?? []) as Json[];
  return {
    id: conversationId,
    updatedTime: str(json.updated_time),
    participantIds: [],
    messages: messages.map((m) => ({
      id: String(m.id),
      createdTime: str(m.created_time) ?? "",
      fromId: (m.from as Json | undefined)?.id != null ? String((m.from as Json).id) : null,
      fromUsername: str((m.from as Json | undefined)?.username),
      text: str(m.message),
      storyReply: Boolean((m.story as Json | undefined)?.reply_to),
    })),
  };
}

/** Resposta pública embaixo do comentário. */
export async function replyToComment(token: string, commentId: string, message: string) {
  const json = await graphPost(`${commentId}/replies`, token, { message }, { timeoutMs: SEND_TIMEOUT_MS });
  return { id: json.id != null ? String(json.id) : null };
}

/* ---------- Avisos na hora (webhooks) ---------- */

/** O que a Meta avisa na hora: comentário novo e mensagem nova no direct. */
export const NOTICE_FIELDS = ["comments", "messages"] as const;

/**
 * Liga os avisos na hora de uma conta (se ainda não estiverem ligados). Precisa ser feito em cada conta conectada,
 * e de novo se a Meta desligar: ela desliga os do direct quando o servidor fica cerca de 1 hora sem responder.
 * Devolve true quando precisou ligar.
 */
export async function turnOnNotices(token: string, igUserId: string): Promise<boolean> {
  const json = await graphGet(`${igUserId}/subscribed_apps`, token);
  const apps = Array.isArray(json.data) ? (json.data as Json[]) : [];
  // A resposta traz só este app (o token é dele). Se vier outro formato, liga de novo: repetir não faz mal.
  const fields = new Set(apps.flatMap((app) => (Array.isArray(app.subscribed_fields) ? app.subscribed_fields.map(String) : [])));
  if (NOTICE_FIELDS.every((field) => fields.has(field))) return false;
  const result = await graphPost(`${igUserId}/subscribed_apps`, token, { subscribed_fields: NOTICE_FIELDS.join(",") });
  if (result.success !== true) throw new InstagramApiError("Avisos na hora: a Meta não confirmou.", 200);
  return true;
}

/** Para de receber os avisos de uma conta que saiu do painel. */
export async function turnOffNotices(token: string, igUserId: string): Promise<void> {
  await graphDelete(`${igUserId}/subscribed_apps`, token);
}

/* ---------- Publicação (Fase 2) ---------- */

/** Cria um container de mídia (foto, vídeo, item de carrossel, carrossel, Reel ou story). Devolve o ID. */
export async function createMediaContainer(
  token: string,
  igUserId: string,
  params: Record<string, string | boolean>,
): Promise<string> {
  const json = await graphPost(`${igUserId}/media`, token, params);
  if (json.id == null) throw new InstagramApiError("Container: resposta sem id", 200);
  return String(json.id);
}

/**
 * Envio direto para a Meta ("upload retomável"): manda um pedaço do vídeo para o container, sem link público.
 * `offset` é onde o pedaço começa e `fileSize` o tamanho total. Devolve true quando o arquivo chegou inteiro.
 */
export async function uploadContainerChunk(
  token: string,
  containerId: string,
  chunk: ArrayBuffer | Uint8Array,
  offset: number,
  fileSize: number,
): Promise<{ complete: boolean }> {
  const res = await fetch(`https://rupload.facebook.com/ig-api-upload/${env.graphVersion}/${containerId}`, {
    method: "POST",
    headers: {
      Authorization: `OAuth ${token}`,
      offset: String(offset),
      file_size: String(fileSize),
      "Content-Type": "application/octet-stream",
    },
    body: chunk as BodyInit,
    cache: "no-store",
  });
  // 206 = pedaço recebido, falta o resto; 200 = arquivo completo.
  if (res.status === 206) return { complete: false };
  const text = await res.text();
  if (!res.ok) throw new InstagramApiError(`Envio do vídeo para a Meta falhou (${res.status}): ${text.slice(0, 200)}`, res.status);
  return { complete: true };
}

/** Quantos bytes do vídeo a Meta já tem (na conexão atual). */
export async function getUploadOffset(token: string, containerId: string): Promise<number> {
  const res = await fetch(`https://rupload.facebook.com/ig-api-upload/${env.graphVersion}/${containerId}`, {
    headers: { Authorization: `OAuth ${token}` },
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as { offset?: number };
  return Number(json.offset) || 0;
}

/**
 * Manda para a Meta um vídeo que está guardado em partes no nosso armazenamento.
 * A Meta só junta pedaços que chegam pela MESMA conexão, então tudo sai daqui, em sequência: pergunta uma vez
 * quantos bytes ela já tem e segue dali, uma parte inteira por pedido (poucos pedidos: a Meta limita a 10 por segundo).
 * `retryAfterMs` vem preenchido quando a Meta pede para esperar.
 */
export async function forwardStoredVideo(
  token: string,
  containerId: string,
  partUrls: string[],
  partSize: number,
  fileSize: number,
  deadline: number,
): Promise<{ complete: boolean; offset: number; retryAfterMs?: number }> {
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  let offset = await getUploadOffset(token, containerId);
  let failures = 0;
  while (offset < fileSize) {
    if (Date.now() > deadline) return { complete: false, offset };

    // Lê do armazenamento o que falta da parte atual.
    const index = Math.floor(offset / partSize);
    const inPart = offset - index * partSize;
    const length = Math.min(partSize - inPart, fileSize - offset);
    const stored = await fetch(partUrls[index], { headers: { Range: `bytes=${inPart}-${inPart + length - 1}` }, cache: "no-store" });
    if (!stored.ok) throw new InstagramApiError(`Não deu para ler a parte ${index + 1} do vídeo guardado (${stored.status}).`, 502);
    const chunk = new Uint8Array(await stored.arrayBuffer());
    if (chunk.byteLength !== length) throw new InstagramApiError("Parte do vídeo com tamanho inesperado.", 502);

    try {
      const sent = await uploadContainerChunk(token, containerId, chunk, offset, fileSize);
      if (sent.complete) return { complete: true, offset: fileSize };
      offset += length;
      failures = 0;
    } catch (err) {
      const status = err instanceof InstagramApiError ? err.status : 0;
      // A Meta pediu para esperar (limite de pedidos): devolve o controle e quem chamou tenta depois.
      if (status === 429) return { complete: false, offset, retryAfterMs: 60_000 };
      if (++failures > 3) throw err instanceof InstagramApiError ? err : new InstagramApiError(`Conexão com a Meta caiu: ${describe(err)}`, 502);
      await pause(1500 * failures);
      // 412 (ponto de início errado), conexão caída ou erro com o pedaço aceito: pergunta de novo onde ela está.
      offset = await getUploadOffset(token, containerId).catch(() => 0);
    }
  }
  return { complete: true, offset: fileSize };
}

const describe = (err: unknown) => {
  const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : "";
  return `${err instanceof Error ? err.message : String(err)}${cause}`;
};

/** Andamento do container: FINISHED, IN_PROGRESS, ERROR, EXPIRED ou PUBLISHED. */
export async function getContainerStatus(token: string, containerId: string) {
  const json = await graphGet(containerId, token, { fields: "status_code,status" });
  return { code: str(json.status_code) ?? "UNKNOWN", detail: str(json.status) };
}

/** Publica um container pronto. Devolve o ID do post publicado. */
export async function publishContainer(token: string, igUserId: string, containerId: string): Promise<string> {
  const json = await graphPost(`${igUserId}/media_publish`, token, { creation_id: containerId });
  if (json.id == null) throw new InstagramApiError("Publicar: resposta sem id", 200);
  return String(json.id);
}

/** Quantos posts a conta publicou pela API nas últimas 24h e o limite (hoje, 100). */
export async function getPublishingLimit(token: string, igUserId: string) {
  const json = await graphGet(`${igUserId}/content_publishing_limit`, token, { fields: "config,quota_usage" });
  const item = (Array.isArray(json.data) ? (json.data as Json[])[0] : json) ?? {};
  const config = (item.config ?? {}) as Json;
  return { used: Number(item.quota_usage) || 0, total: Number(config.quota_total) || 100 };
}

/** 6. Perfil de uma conta profissional do Instagram. */
export async function getInstagramProfile(token: string, igUserId: string): Promise<InstagramProfile> {
  const json = await graphGet(igUserId, token, { fields: PROFILE_FIELDS });
  if (typeof json.username !== "string") {
    throw new InstagramApiError("Perfil: resposta sem username", 200);
  }
  return {
    igUserId: String(json.id ?? igUserId),
    username: json.username,
    name: typeof json.name === "string" ? json.name : null,
    profilePictureUrl: typeof json.profile_picture_url === "string" ? json.profile_picture_url : null,
    followersCount: numberOrNull(json.followers_count),
    followsCount: numberOrNull(json.follows_count),
    mediaCount: numberOrNull(json.media_count),
  };
}

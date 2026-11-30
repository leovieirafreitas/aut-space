import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "./db";
import { parseKeywords } from "./matching";
import type { PostTrigger } from "./publisher";

/* Agenda (Fase 2): criar, listar e cancelar posts agendados. O publicador (publisher.ts) faz o resto. */

export type PostKind = "IMAGE" | "CAROUSEL" | "REELS" | "STORIES";
export type MediaInput = { url: string; type: "image" | "video" };

export type NewPost = {
  accountId: string;
  kind: PostKind;
  caption: string | null;
  media: MediaInput[];
  /** null = publicar agora. */
  scheduledAt: Date | null;
  trigger?: {
    template: "link" | "nudge" | "follow_gate" | "gift_followers" | "custom";
    keywords: string[];
    dmText: string;
    linkUrl?: string | null;
    publicReplyText?: string | null;
    gateText?: string | null;
    nudgeText?: string | null;
  } | null;
};

export type ScheduledPost = {
  id: string;
  kind: PostKind;
  caption: string | null;
  media: MediaInput[];
  scheduledAt: string;
  status: "scheduled" | "publishing" | "published" | "failed" | "canceled";
  permalink: string | null;
  publishedAt: string | null;
  lastError: string | null;
  hasTrigger: boolean;
  automationId: string | null;
};

const GATE = new Set(["follow_gate", "gift_followers"]);
/** A Meta baixa a mídia por este endereço: precisa ser https e público. */
function checkMediaUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `Endereço inválido: ${raw}`;
  }
  if (url.protocol !== "https:") return `A mídia precisa estar em um endereço https público: ${raw}`;
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/i.test(url.hostname) || !url.hostname.includes(".")) {
    return `Endereço não é público: ${raw}`;
  }
  return null;
}

const MAX_BYTES = 50 * 1024 * 1024;
const MIME_EXT: Record<string, string> = { "image/jpeg": "jpg", "video/mp4": "mp4", "video/quicktime": "mov" };

/**
 * Copia a mídia para o nosso armazenamento (bucket "posts"), para o post não depender de um endereço
 * de fora que pode expirar até a hora de publicar. Se não der para copiar, devolve null e fica o original.
 */
export async function mirrorMedia(m: MediaInput): Promise<{ path: string; url: string; mime: string } | null> {
  if (checkMediaUrl(m.url)) return null;
  try {
    const res = await fetch(m.url, { signal: AbortSignal.timeout(45_000) });
    if (!res.ok) return null;
    const declared = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const mime = MIME_EXT[declared] ? declared : m.type === "video" ? "video/mp4" : "image/jpeg";
    if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return null;
    const path = `mcp/${new Date().toISOString().slice(0, 10)}/${randomBytes(16).toString("hex")}.${MIME_EXT[mime]}`;
    const { error } = await db().storage.from("posts").upload(path, bytes, { contentType: mime, upsert: false });
    if (error) return null;
    return { path, url: db().storage.from("posts").getPublicUrl(path).data.publicUrl, mime };
  } catch {
    return null;
  }
}

/** Confere as regras do Instagram e devolve o erro em português, ou null se está tudo certo. */
export function validatePost(post: NewPost): string | null {
  const { kind, media } = post;
  if (media.length === 0) return "Faltou a mídia do post.";
  for (const m of media) {
    const problem = checkMediaUrl(m.url);
    if (problem) return problem;
  }
  if (kind === "IMAGE" && (media.length !== 1 || media[0].type !== "image")) return "Foto: mande exatamente 1 imagem (JPEG).";
  if (kind === "REELS" && (media.length !== 1 || media[0].type !== "video")) return "Reel: mande exatamente 1 vídeo (MP4).";
  if (kind === "STORIES" && media.length !== 1) return "Story: mande 1 imagem ou 1 vídeo por vez.";
  if (kind === "CAROUSEL" && (media.length < 2 || media.length > 10)) return "Carrossel: de 2 a 10 itens.";
  if ((post.caption?.length ?? 0) > 2200) return "A legenda pode ter até 2.200 caracteres.";
  if (post.scheduledAt) {
    const delta = post.scheduledAt.getTime() - Date.now();
    if (Number.isNaN(delta)) return "Data inválida.";
    if (delta < -5 * 60_000) return "A data já passou.";
    if (delta > 75 * 86_400_000) return "Dá para agendar com até 75 dias de antecedência.";
  }
  if (post.trigger) {
    if (kind === "STORIES") return "Story não recebe comentários: não dá para ligar um fluxo nele.";
    if (parseKeywords(post.trigger.keywords.join(",")).length === 0) return "O fluxo precisa de pelo menos uma palavra-chave.";
    if (!post.trigger.dmText.trim()) return "O fluxo precisa da mensagem do direct.";
    if (post.trigger.linkUrl && !/^https:\/\//.test(post.trigger.linkUrl)) return "O link do fluxo precisa começar com https://";
    if (GATE.has(post.trigger.template) && !post.trigger.gateText?.trim()) {
      return "No modelo só para seguidores, faltou a mensagem que pede para seguir.";
    }
  }
  return null;
}

export async function createScheduledPost(post: NewPost): Promise<{ id: string; scheduledAt: string }> {
  const problem = validatePost(post);
  if (problem) throw new Error(problem);
  const t = post.trigger;
  const trigger: PostTrigger | null = t
    ? {
        template: t.template,
        keywords: parseKeywords(t.keywords.join(",")),
        dm_text: t.dmText.trim(),
        link_url: t.linkUrl ?? null,
        public_reply_text: t.publicReplyText?.trim() || null,
        gate_text: t.gateText?.trim() || null,
        nudge_text: t.nudgeText?.trim() || null,
      }
    : null;
  const scheduledAt = (post.scheduledAt ?? new Date()).toISOString();
  const media = await Promise.all(
    post.media.map(async (m) => {
      const copy = await mirrorMedia(m);
      return copy
        ? { path: copy.path, url: copy.url, type: m.type, mime: copy.mime, source: m.url }
        : { path: null, url: m.url, type: m.type, mime: m.type === "video" ? "video/mp4" : "image/jpeg" };
    }),
  );
  const { data, error } = await db()
    .from("scheduled_posts")
    .insert({
      account_id: post.accountId,
      kind: post.kind,
      caption: post.caption?.trim() || null,
      media,
      scheduled_at: scheduledAt,
      trigger,
    })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) throw new Error(`Supabase: ${error?.message ?? "sem resposta"}`);
  return { id: data.id, scheduledAt };
}

type Row = {
  id: string;
  kind: PostKind;
  caption: string | null;
  media: MediaInput[];
  scheduled_at: string;
  status: ScheduledPost["status"];
  permalink: string | null;
  published_at: string | null;
  last_error: string | null;
  trigger: unknown;
  automation_id: string | null;
};

const COLUMNS = "id, kind, caption, media, scheduled_at, status, permalink, published_at, last_error, trigger, automation_id";

const toPost = (r: Row): ScheduledPost => ({
  id: r.id,
  kind: r.kind,
  caption: r.caption,
  media: (r.media ?? []).map((m) => ({ url: m.url, type: m.type })),
  scheduledAt: r.scheduled_at,
  status: r.status,
  permalink: r.permalink,
  publishedAt: r.published_at,
  lastError: r.last_error,
  hasTrigger: r.trigger != null,
  automationId: r.automation_id,
});

/** Próximos (agendados e publicando) e os últimos já resolvidos. */
export async function listScheduledPosts(accountId: string, limit = 30): Promise<ScheduledPost[]> {
  const [pending, done] = await Promise.all([
    db()
      .from("scheduled_posts")
      .select(COLUMNS)
      .eq("account_id", accountId)
      .in("status", ["scheduled", "publishing"])
      .order("scheduled_at", { ascending: true })
      .limit(limit)
      .returns<Row[]>(),
    db()
      .from("scheduled_posts")
      .select(COLUMNS)
      .eq("account_id", accountId)
      .in("status", ["published", "failed", "canceled"])
      .order("scheduled_at", { ascending: false })
      .limit(limit)
      .returns<Row[]>(),
  ]);
  if (pending.error || done.error) throw new Error(`Supabase: ${(pending.error ?? done.error)!.message}`);
  return [...(pending.data ?? []), ...(done.data ?? [])].map(toPost);
}

/** Cancela um post que ainda não começou a ser publicado. Devolve false se já saiu (ou não existe). */
export async function cancelScheduledPost(id: string): Promise<boolean> {
  const { data, error } = await db()
    .from("scheduled_posts")
    .update({ status: "canceled" })
    .eq("id", id)
    .eq("status", "scheduled")
    .select("id");
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).length > 0;
}

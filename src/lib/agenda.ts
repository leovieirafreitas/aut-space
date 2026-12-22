import "server-only";
import { randomBytes } from "node:crypto";
import { ownedAccountIds } from "./accounts";
import { db } from "./db";
import { parseKeywords } from "./matching";
import { remember } from "./memory";
import type { PostTrigger } from "./publisher";
import { wasRemoved } from "./removed";
import { deleteR2Objects, listR2Objects, presignR2, r2Enabled, r2KeyFromUrl, r2PublicUrl, R2_MAX_BYTES } from "./r2";

/* Agenda (Fase 2): criar, listar e cancelar posts agendados. O publicador (publisher.ts) faz o resto. */

export type PostKind = "IMAGE" | "CAROUSEL" | "REELS" | "STORIES";
export type MediaInput = {
  url: string;
  type: "image" | "video";
  /** Reel enviado direto para a Meta: cópia de prévia no nosso armazenamento, em uma ou mais partes. */
  preview?: string[];
  /** Capa (JPEG) para a miniatura. */
  poster?: string | null;
  /** Capa escolhida para o Reel (JPEG público). Vai para o Instagram como capa do vídeo. */
  cover?: string | null;
};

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
  accountId: string;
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

/** Container da Meta vale 24 h: envio direto só para publicar agora ou nas próximas 20 h. */
export const DIRECT_UPLOAD_MAX_AHEAD_MS = 20 * 60 * 60 * 1000;
const OUR_BUCKET = "/storage/v1/object/public/posts/";
/** O endereço é de um arquivo nosso (Supabase ou R2)? */
export const isOurUrl = (url: string | null | undefined) => Boolean(url && (url.includes(OUR_BUCKET) || r2KeyFromUrl(url)));

/** Apaga arquivos nossos pelos endereços, onde quer que estejam (Supabase ou R2). */
async function deleteStoredUrls(urls: (string | null | undefined)[]) {
  const supabase = new Set<string>();
  const r2 = new Set<string>();
  for (const url of urls) {
    const key = r2KeyFromUrl(url);
    if (key) r2.add(key);
    const path = storedPath(url);
    if (path) supabase.add(path);
  }
  if (supabase.size > 0) await db().storage.from("posts").remove([...supabase]);
  if (r2.size > 0) await deleteR2Objects([...r2]);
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
  for (const m of media) {
    if (!m.cover) continue;
    if (kind !== "REELS") return "Capa só vale para Reel.";
    const coverProblem = checkMediaUrl(m.cover);
    if (coverProblem) return `Capa: ${coverProblem}`;
  }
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
      // A capa do Reel também serve de miniatura na Agenda.
      const extra = m.cover
        ? { cover: m.cover, poster: m.cover }
        : m.poster && isOurUrl(m.poster)
          ? { poster: m.poster }
          : {};
      if (isOurUrl(m.url)) {
        return { path: storedPath(m.url) ?? r2KeyFromUrl(m.url), url: m.url, type: m.type, mime: m.type === "video" ? "video/mp4" : "image/jpeg", ...extra };
      }
      const copy = await mirrorMedia(m);
      return copy
        ? { path: copy.path, url: copy.url, type: m.type, mime: copy.mime, source: m.url, ...extra }
        : { path: null, url: m.url, type: m.type, mime: m.type === "video" ? "video/mp4" : "image/jpeg", ...extra };
    }),
  );
  // Copiar a mídia pode levar quase um minuto: a conta pode ter saído do painel nesse tempo.
  if (wasRemoved(post.accountId)) throw new Error("Essa conta foi removida do painel. O post não foi agendado.");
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
  account_id: string;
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

const COLUMNS = "id, account_id, kind, caption, media, scheduled_at, status, permalink, published_at, last_error, trigger, automation_id";

const toPost = (r: Row): ScheduledPost => ({
  id: r.id,
  accountId: r.account_id,
  kind: r.kind,
  caption: r.caption,
  media: (r.media ?? []).map((m) => ({
    url: m.url,
    type: m.type,
    preview: m.preview ?? [],
    poster: m.poster ?? null,
    cover: m.cover ?? null,
  })),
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
  return remember(`agenda ${accountId} ${limit}`, ["scheduled_posts", "automations"], async () => {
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
  });
}

/** Quantos posts de uma conta ainda vão sair. */
export async function countPendingPosts(accountId: string): Promise<number> {
  return remember(`posts por sair ${accountId}`, ["scheduled_posts"], async () => {
    const { count, error } = await db()
      .from("scheduled_posts")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .in("status", ["scheduled", "publishing"]);
    if (error) throw new Error(`Supabase: ${error.message}`);
    return count ?? 0;
  });
}

/** Caminho do arquivo dentro do nosso armazenamento, ou null se o endereço é de fora. */
function storedPath(url: string | null | undefined): string | null {
  if (!url || !url.includes(OUR_BUCKET)) return null;
  const path = url.split(OUR_BUCKET)[1];
  return path ? decodeURIComponent(path.split("?")[0]) : null;
}

/**
 * Apaga do nosso armazenamento tudo o que um post guardou: o vídeo ou as fotos, as partes e a prévia.
 * Só a capa (um JPEG pequeno) fica, para o histórico continuar com a miniatura.
 */
export async function removePreviewFiles(media: unknown) {
  const urls: (string | undefined)[] = [];
  for (const m of (Array.isArray(media) ? media : []) as { url?: string; preview?: string[] }[]) {
    urls.push(m.url, ...(m.preview ?? []));
  }
  await deleteUnusedUrls(urls);
}

/**
 * Apaga arquivos guardados, menos os que algum post ainda por sair usa: o mesmo vídeo ou a mesma capa pode estar
 * agendado em mais de uma conta (pelo Claude). O post de onde eles vieram já precisa ter sido mudado no banco.
 */
async function deleteUnusedUrls(candidates: (string | null | undefined)[]) {
  const urls = candidates.filter(Boolean);
  if (urls.length === 0) return;
  const { data: pending, error } = await db()
    .from("scheduled_posts")
    .select("media")
    .in("status", ["scheduled", "publishing"])
    .returns<{ media: unknown }[]>();
  // Sem essa lista não dá para saber: a faxina diária apaga depois.
  if (error || !pending) return;
  const inUse = new Set<string | null | undefined>();
  for (const post of pending) {
    for (const m of (Array.isArray(post.media) ? post.media : []) as { url?: string; preview?: string[]; poster?: string; cover?: string }[]) {
      for (const url of [m.url, m.poster, m.cover, ...(m.preview ?? [])]) inUse.add(url);
    }
  }
  await deleteStoredUrls(urls.filter((url) => !inUse.has(url)));
}

/**
 * Faxina diária: apaga arquivos com mais de 24 h que não pertencem a nenhum post ainda por sair
 * (envios abandonados, posts que falharam, sobras). Capas de posts do histórico são mantidas.
 */
export async function cleanupStorage(maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
  const { data: posts, error } = await db().from("scheduled_posts").select("status, media").returns<{ status: string; media: unknown }[]>();
  // Sem a lista dos posts não dá para saber o que ainda vai sair: não apaga nada.
  if (error || !posts) throw new Error(`Supabase: ${error?.message ?? "sem a lista de posts"}`);
  const keep = new Set<string>();
  for (const post of posts ?? []) {
    const pending = post.status === "scheduled" || post.status === "publishing";
    for (const m of (Array.isArray(post.media) ? post.media : []) as { url?: string; preview?: string[]; poster?: string | null }[]) {
      const urls = pending ? [m.url, m.poster, ...(m.preview ?? [])] : [m.poster];
      for (const url of urls) {
        const path = storedPath(url);
        if (path) keep.add(path);
      }
    }
  }
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;

  // R2: mesma regra. O que ainda vai sair (e as capas do histórico) fica; o resto com mais de 24 h é apagado.
  if (r2Enabled()) {
    const keepR2 = new Set<string>();
    for (const post of posts ?? []) {
      const pending = post.status === "scheduled" || post.status === "publishing";
      for (const m of (Array.isArray(post.media) ? post.media : []) as { url?: string; preview?: string[]; poster?: string | null }[]) {
        for (const url of pending ? [m.url, m.poster, ...(m.preview ?? [])] : [m.poster]) {
          const key = r2KeyFromUrl(url);
          if (key) keepR2.add(key);
        }
      }
    }
    const old = (await listR2Objects("painel/")).filter((o) => o.modified.getTime() < cutoff && !keepR2.has(o.key)).map((o) => o.key);
    if (old.length > 0) {
      await deleteR2Objects(old);
      removed += old.length;
    }
  }

  for (const top of ["painel", "mcp"]) {
    const { data: days } = await db().storage.from("posts").list(top, { limit: 1000 });
    for (const day of days ?? []) {
      const { data: files } = await db().storage.from("posts").list(`${top}/${day.name}`, { limit: 1000 });
      const old = (files ?? [])
        .filter((f) => new Date(f.created_at ?? 0).getTime() < cutoff)
        .map((f) => `${top}/${day.name}/${f.name}`)
        .filter((path) => !keep.has(path));
      if (old.length > 0) {
        await db().storage.from("posts").remove(old);
        removed += old.length;
      }
    }
  }
  return removed;
}

/** Cancela um post que ainda não começou a ser publicado. Devolve false se já saiu (ou não existe). */
export async function cancelScheduledPost(id: string): Promise<boolean> {
  const { data, error } = await db()
    .from("scheduled_posts")
    .update({ status: "canceled" })
    .eq("id", id)
    .in("account_id", await ownedAccountIds())
    .eq("status", "scheduled")
    .select("id, media");
  if (error) throw new Error(`Supabase: ${error.message}`);
  for (const row of data ?? []) await removePreviewFiles(row.media).catch(() => {});
  return (data ?? []).length > 0;
}

/** Cancela tudo que uma conta ainda ia publicar, inclusive o que já começou. Quem chama confere de quem é a conta. */
export async function cancelPostsOf(accountId: string): Promise<number> {
  const { data, error } = await db()
    .from("scheduled_posts")
    .update({ status: "canceled" })
    .eq("account_id", accountId)
    .in("status", ["scheduled", "publishing"])
    .select("id, media");
  if (error) throw new Error(`Supabase: ${error.message}`);
  await removePreviewFiles((data ?? []).flatMap((row) => row.media ?? [])).catch(() => {});
  return (data ?? []).length;
}

function buildTrigger(t: NewPost["trigger"]): PostTrigger | null {
  if (!t) return null;
  return {
    template: t.template,
    keywords: parseKeywords(t.keywords.join(",")),
    dm_text: t.dmText.trim(),
    link_url: t.linkUrl ?? null,
    public_reply_text: t.publicReplyText?.trim() || null,
    gate_text: t.gateText?.trim() || null,
    nudge_text: t.nudgeText?.trim() || null,
  };
}

/**
 * Reel cujo vídeo já foi enviado direto para a Meta (container pronto). Não tem link nem arquivo guardado:
 * na hora marcada o publicador só confirma a publicação.
 */
export async function createDirectReel(input: {
  accountId: string;
  containerId: string;
  caption: string | null;
  scheduledAt: Date | null;
  fileName: string | null;
  previewUrls?: string[];
  posterUrl?: string | null;
  trigger?: NewPost["trigger"];
}): Promise<{ id: string; scheduledAt: string }> {
  // Prévia e capa só valem se estiverem no nosso armazenamento.
  const ours = (url: string) => url.startsWith("https://") && isOurUrl(url);
  const preview = (input.previewUrls ?? []).filter(ours).slice(0, 25);
  const poster = input.posterUrl && ours(input.posterUrl) ? input.posterUrl : null;
  const when = input.scheduledAt ?? new Date();
  const delta = when.getTime() - Date.now();
  if (Number.isNaN(delta)) throw new Error("Data inválida.");
  if (delta < -5 * 60_000) throw new Error("A data já passou.");
  if (delta > DIRECT_UPLOAD_MAX_AHEAD_MS) {
    throw new Error("O vídeo enviado direto para a Meta vale 24 horas: agende para as próximas 20 horas.");
  }
  // Reaproveita as regras do fluxo (palavras, mensagem, link, portão).
  const problem = input.trigger
    ? validatePost({
        accountId: input.accountId,
        kind: "REELS",
        caption: input.caption,
        media: [{ url: "https://direto.meta/video.mp4", type: "video" }],
        scheduledAt: when,
        trigger: input.trigger,
      })
    : (input.caption?.length ?? 0) > 2200
      ? "A legenda pode ter até 2.200 caracteres."
      : null;
  if (problem) throw new Error(problem);

  const scheduledAt = when.toISOString();
  const { data, error } = await db()
    .from("scheduled_posts")
    .insert({
      account_id: input.accountId,
      kind: "REELS",
      caption: input.caption?.trim() || null,
      media: [{ path: null, url: "", type: "video", mime: "video/mp4", direct: true, name: input.fileName, preview, poster }],
      scheduled_at: scheduledAt,
      container_id: input.containerId,
      trigger: buildTrigger(input.trigger),
    })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) throw new Error(`Supabase: ${error?.message ?? "sem resposta"}`);
  return { id: data.id, scheduledAt };
}

/**
 * Endereço assinado para o navegador (ou o Claude) mandar um arquivo direto para o armazenamento.
 * Com o R2 ligado: vídeo de qualquer tamanho até 5 GB, num envio só. Sem o R2: Supabase, até 50 MB.
 */
export async function createUploadTarget(
  mime: string,
  size: number,
): Promise<{ uploadUrl: string; publicUrl: string; storage: "r2" | "supabase" }> {
  const ext = MIME_EXT[mime];
  if (!ext) throw new Error("Formato não aceito. Use imagem JPEG ou vídeo MP4/MOV.");
  // Limite de 5 GB por cliente: o que já está guardado mais este arquivo não pode passar disso.
  const usage = await getStorageUsage(true);
  if (usage.usedBytes + size > usage.limitBytes) {
    const free = Math.max(0, usage.limitBytes - usage.usedBytes);
    throw new Error(
      `Armazenamento cheio: restam ${(free / 1048576).toFixed(0)} MB dos 5 GB e este arquivo tem ${(size / 1048576).toFixed(0)} MB. ` +
        "Os arquivos são apagados quando os posts saem; cancele ou espere algum post agendado sair.",
    );
  }
  const name = `painel/${new Date().toISOString().slice(0, 10)}/${randomBytes(16).toString("hex")}.${ext}`;
  if (r2Enabled()) {
    if (size <= 0 || size > R2_MAX_BYTES) throw new Error("O arquivo passa de 5 GB.");
    return { uploadUrl: presignR2("PUT", name, 2 * 60 * 60), publicUrl: r2PublicUrl(name), storage: "r2" };
  }
  if (size <= 0 || size > MAX_BYTES) throw new Error("O arquivo passa de 50 MB.");
  const { data, error } = await db().storage.from("posts").createSignedUploadUrl(name);
  if (error || !data) throw new Error(`Armazenamento: ${error?.message ?? "sem resposta"}`);
  return { uploadUrl: data.signedUrl, publicUrl: db().storage.from("posts").getPublicUrl(name).data.publicUrl, storage: "supabase" };
}

/**
 * Exclui do histórico um post já resolvido (cancelado, com falha ou publicado) ou todos os cancelados de uma conta,
 * e apaga a capa guardada. Nunca mexe em post que ainda vai sair nem no que já está no Instagram.
 */
export async function deleteResolvedPosts(which: { id: string } | { canceledOf: string }): Promise<number> {
  const owned = db().from("scheduled_posts").delete().in("account_id", await ownedAccountIds());
  const query =
    "id" in which
      ? owned.eq("id", which.id).in("status", ["canceled", "failed", "published"])
      : owned.eq("account_id", which.canceledOf).eq("status", "canceled");
  const { data, error } = await query.select("media");
  if (error) throw new Error(`Supabase: ${error.message}`);
  const posters: (string | null | undefined)[] = [];
  for (const row of data ?? []) {
    await removePreviewFiles(row.media).catch(() => {});
    for (const m of (Array.isArray(row.media) ? row.media : []) as { poster?: string | null }[]) posters.push(m.poster);
  }
  await deleteUnusedUrls(posters).catch(() => {});
  return (data ?? []).length;
}

/** Um post da Agenda, de qualquer conta do dono atual. */
export async function getScheduledPost(id: string): Promise<ScheduledPost | null> {
  const { data, error } = await db()
    .from("scheduled_posts")
    .select(COLUMNS)
    .in("account_id", await ownedAccountIds())
    .eq("id", id)
    .maybeSingle<Row>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data ? toPost(data) : null;
}

/**
 * Edita um post que ainda não saiu: legenda, horário e capa (só Reel).
 * A legenda e a capa vão para a Meta junto com o vídeo, então, se o vídeo já tinha sido entregue adiantado,
 * a entrega é refeita com os dados novos (o arquivo continua guardado até o post sair).
 * `coverUrl`: endereço novo, `null` para tirar a capa, ou `undefined` para não mexer.
 */
export async function updateScheduledPost(
  id: string,
  changes: { caption?: string | null; scheduledAt?: Date | null; coverUrl?: string | null },
): Promise<void> {
  const { data: row } = await db()
    .from("scheduled_posts")
    .select("kind, status, caption, media, scheduled_at")
    .in("account_id", await ownedAccountIds())
    .eq("id", id)
    .maybeSingle<{ kind: PostKind; status: string; caption: string | null; media: (MediaInput & Record<string, unknown>)[]; scheduled_at: string }>();
  if (!row) throw new Error("Post não encontrado.");
  if (row.status !== "scheduled") throw new Error("Esse post já começou a ser publicado e não dá mais para editar.");

  const media = [...(row.media ?? [])];
  const first = media[0];
  const captionChanged = changes.caption !== undefined && (changes.caption?.trim() || null) !== row.caption;
  const coverChanged = changes.coverUrl !== undefined && (changes.coverUrl ?? null) !== (first?.cover ?? null);
  if ((captionChanged || coverChanged) && !first?.url) {
    throw new Error("O vídeo deste post foi direto para a Meta com a legenda e a capa antigas. Cancele e crie o post de novo para mudar.");
  }
  if ((changes.caption?.length ?? 0) > 2200) throw new Error("A legenda pode ter até 2.200 caracteres.");

  const update: Record<string, unknown> = {};
  if (changes.caption !== undefined) update.caption = changes.caption?.trim() || null;
  if (changes.scheduledAt) {
    const delta = changes.scheduledAt.getTime() - Date.now();
    if (Number.isNaN(delta)) throw new Error("Data inválida.");
    if (delta < -5 * 60_000) throw new Error("A data já passou.");
    if (delta > 75 * 86_400_000) throw new Error("Dá para agendar com até 75 dias de antecedência.");
    if (!first?.url && delta > DIRECT_UPLOAD_MAX_AHEAD_MS) {
      throw new Error("O vídeo deste post já está na Meta, que guarda por 24 horas: o novo horário precisa ser nas próximas 20 horas.");
    }
    update.scheduled_at = changes.scheduledAt.toISOString();
  }

  let oldCover: string | null = null;
  if (coverChanged) {
    if (row.kind !== "REELS") throw new Error("Capa só vale para Reel.");
    if (changes.coverUrl) {
      const problem = checkMediaUrl(changes.coverUrl);
      if (problem) throw new Error(`Capa: ${problem}`);
    }
    oldCover = (first.cover as string | null | undefined) ?? null;
    // Sem capa: a miniatura volta a ser o que era (um quadro do vídeo), se ainda existir.
    const poster = changes.coverUrl ?? (first.poster && first.poster !== oldCover ? first.poster : null);
    media[0] = { ...first, cover: changes.coverUrl ?? null, poster };
    update.media = media;
  }
  // Legenda ou capa mudou: a entrega adiantada (se houve) é descartada e refeita com os dados novos.
  if (captionChanged || coverChanged) Object.assign(update, { container_id: null, children_ids: null });
  if (Object.keys(update).length === 0) return;

  const { data: done, error } = await db()
    .from("scheduled_posts")
    .update({ ...update, last_error: null, attempts: 0 })
    .eq("id", id)
    .eq("status", "scheduled")
    .select("id");
  if (error) throw new Error(`Supabase: ${error.message}`);
  if (!done?.length) throw new Error("Esse post acabou de começar a ser publicado e não dá mais para editar.");
  if (oldCover && oldCover !== changes.coverUrl) await deleteUnusedUrls([oldCover]).catch(() => {});
}

/** Limite de armazenamento por cliente. */
export const STORAGE_LIMIT_BYTES = 5 * 1024 * 1024 * 1024;

type Usage = { at: number; bytes: number };
/** Lembrado por todo o servidor (telas e rotas carregam cópias separadas deste arquivo). */
const shared = globalThis as typeof globalThis & { autSpaceUsage?: Usage };

/** Quanto espaço os arquivos guardados ocupam (R2 + Supabase). O menu usa a última medida, de até 1 minuto. */
export async function getStorageUsage(fresh = false): Promise<{ usedBytes: number; limitBytes: number }> {
  let usage = shared.autSpaceUsage;
  if (fresh || !usage || Date.now() - usage.at > 60_000) {
    const folders = [r2Bytes(), supabaseBytes("painel"), supabaseBytes("mcp")];
    usage = { at: Date.now(), bytes: (await Promise.all(folders)).reduce((sum, bytes) => sum + bytes, 0) };
    shared.autSpaceUsage = usage;
  }
  return { usedBytes: usage.bytes, limitBytes: STORAGE_LIMIT_BYTES };
}

async function r2Bytes(): Promise<number> {
  if (!r2Enabled()) return 0;
  const objects = await listR2Objects("painel/").catch(() => []);
  return objects.reduce((sum, object) => sum + object.size, 0);
}

/** Cada pasta guarda uma pasta por dia. */
async function supabaseBytes(top: string): Promise<number> {
  const bucket = db().storage.from("posts");
  const { data: days } = await bucket.list(top, { limit: 1000 });
  const files = await Promise.all((days ?? []).map((day) => bucket.list(`${top}/${day.name}`, { limit: 1000 })));
  return files
    .flatMap((folder) => folder.data ?? [])
    .reduce((sum, file) => sum + Number((file.metadata as { size?: number } | null)?.size ?? 0), 0);
}

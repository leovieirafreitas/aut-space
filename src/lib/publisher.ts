import "server-only";
import { db } from "./db";
import { decryptSecret } from "./crypto";
import { removePreviewFiles } from "./agenda";
import { createMediaContainer, cutText, getContainerStatus, getMedia, publishContainer } from "./instagram";

/*
  Publicador da Agenda (Fase 2). Roda junto com o motor: uma vez por minuto, ou a cada 30 s quando há post na hora.
  A Meta publica em duas etapas:
  1. cria um "container" a partir da URL pública da mídia (carrossel: um container por item e depois o do carrossel);
  2. quando o container fica FINISHED (vídeo leva de segundos a minutos), publica com /media_publish.
  Depois de publicado, liga o gatilho que veio junto com o post (se tiver).
*/

const LOCK_MS = 50 * 1000;
const MAX_ATTEMPTS = 3;
/** Se a Meta não terminar de processar em 30 minutos, desiste. */
const PROCESSING_TIMEOUT = 30 * 60 * 1000;
/** Com quanta antecedência a mídia é enviada para a Meta (o container dela vale 24 h). */
const PREPARE_AHEAD = 20 * 60 * 60 * 1000;

/** Post que ainda vai sair. Fora destes, ele foi cancelado (ou resolvido) e nada aqui pode trazê-lo de volta. */
const PENDING = ["scheduled", "publishing"];

type MediaItem = { path: string; url: string; type: "image" | "video"; mime: string; cover?: string | null };

export type PostTrigger = {
  template: string;
  keywords: string[];
  dm_text: string;
  link_url: string | null;
  public_reply_text: string | null;
  gate_text: string | null;
  nudge_text: string | null;
};

type PostRow = {
  id: string;
  account_id: string;
  kind: "IMAGE" | "CAROUSEL" | "REELS" | "STORIES";
  caption: string | null;
  media: MediaItem[];
  share_to_feed: boolean;
  scheduled_at: string;
  status: string;
  children_ids: string[] | null;
  container_id: string | null;
  attempts: number;
  trigger: PostTrigger | null;
  updated_at: string;
  accounts: { ig_user_id: string; access_token_enc: string; status: string } | null;
};

export type PublisherReport = { due: number; containers: number; published: number; waiting: number; failed: number; errors: string[] };

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function runPublisher(options: { postId?: string } = {}): Promise<PublisherReport> {
  const report: PublisherReport = { due: 0, containers: 0, published: 0, waiting: 0, failed: 0, errors: [] };
  const now = new Date();

  // Os que já estão na hora e, dos próximos, só os que ainda não foram enviados para a Meta.
  let query = db()
    .from("scheduled_posts")
    .select(
      "id, account_id, kind, caption, media, share_to_feed, scheduled_at, status, children_ids, container_id, attempts, trigger, updated_at, accounts(ig_user_id, access_token_enc, status)",
    )
    .in("status", PENDING)
    .lte("scheduled_at", new Date(now.getTime() + PREPARE_AHEAD).toISOString())
    .or(`scheduled_at.lte.${now.toISOString()},and(status.eq.scheduled,container_id.is.null,children_ids.is.null)`)
    .order("scheduled_at", { ascending: true })
    .limit(15);
  if (options.postId) query = query.eq("id", options.postId);
  const { data, error } = await query.returns<PostRow[]>();
  if (error) throw new Error(`Supabase: ${error.message}`);
  const isDue = (post: PostRow) => new Date(post.scheduled_at) <= now;

  // Adiantados: posts das próximas 20 h. A Meta baixa e processa a mídia agora (o container vale 24 h), então o post
  // sai na hora exata e não depende mais do link.
  const earlyPosts = (data ?? []).filter((post) => !isDue(post)).slice(0, 5);
  for (const post of earlyPosts) {
    if (!post.accounts || post.accounts.status === "expired") continue;
    if (!(await claim(post.id))) continue;
    try {
      await startPost(decryptSecret(post.accounts.access_token_enc), post.accounts.ig_user_id, post, true);
      report.containers++;
    } catch (err) {
      // Não conta como tentativa: na hora marcada o caminho normal tenta de novo.
      await save(post.id, { last_error: `Preparação: ${errorMessage(err)}` });
      report.errors.push(`${post.id} (preparação): ${errorMessage(err)}`);
    }
  }

  for (const post of (data ?? []).filter(isDue).slice(0, 10)) {
    if (!post.accounts || post.accounts.status === "expired") continue;
    if (!(await claim(post.id))) continue;
    report.due++;
    const token = decryptSecret(post.accounts.access_token_enc);
    const igUserId = post.accounts.ig_user_id;
    try {
      // Já preparado antes da hora: só falta publicar.
      const prepared = post.status === "scheduled" && Boolean(post.container_id || post.children_ids?.length);
      const result =
        post.status === "scheduled" && !prepared ? await startPost(token, igUserId, post) : await continuePost(token, igUserId, post);
      if (result === "container") report.containers++;
      if (result === "published") report.published++;
      if (result === "waiting") report.waiting++;
    } catch (err) {
      const message = errorMessage(err);
      const attempts = post.attempts + 1;
      const giveUp = attempts >= MAX_ATTEMPTS;
      await db()
        .from("scheduled_posts")
        .update({
          // Erro na criação: tenta de novo nas próximas rodadas, até 3 vezes.
          status: giveUp ? "failed" : post.status === "publishing" ? "publishing" : "scheduled",
          attempts,
          last_error: message,
          locked_until: null,
        })
        .eq("id", post.id)
        .in("status", PENDING);
      if (giveUp) {
        report.failed++;
        await removePreviewFiles(post.media).catch(() => {});
      }
      report.errors.push(`${post.id}: ${message}`);
    }
  }
  return report;
}

async function claim(postId: string): Promise<boolean> {
  const now = new Date();
  const { data, error } = await db()
    .from("scheduled_posts")
    .update({ locked_until: new Date(now.getTime() + LOCK_MS).toISOString() })
    .eq("id", postId)
    .in("status", PENDING)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("id");
  if (error) throw new Error(`Supabase: ${error.message}`);
  return (data ?? []).length > 0;
}

const save = (id: string, fields: Record<string, unknown>) =>
  db().from("scheduled_posts").update({ ...fields, locked_until: null }).eq("id", id).in("status", PENDING);

/** 1ª etapa: cria os containers na Meta. */
async function startPost(token: string, igUserId: string, post: PostRow, early = false): Promise<"container"> {
  // Adiantado: guarda os containers mas o post continua "agendado" (ainda dá para cancelar).
  const next = early ? { last_error: null } : { status: "publishing", attempts: post.attempts + 1, last_error: null };
  const caption = post.caption ?? "";
  const [first] = post.media;

  if (post.kind === "CAROUSEL") {
    const children: string[] = [];
    for (const item of post.media) {
      children.push(
        await createMediaContainer(
          token,
          igUserId,
          item.type === "video"
            ? { is_carousel_item: true, media_type: "VIDEO", video_url: item.url }
            : { is_carousel_item: true, image_url: item.url },
        ),
      );
    }
    await save(post.id, { ...next, children_ids: children });
    return "container";
  }

  const params: Record<string, string | boolean> =
    post.kind === "REELS"
      ? {
          media_type: "REELS",
          video_url: first.url,
          caption,
          share_to_feed: post.share_to_feed,
          ...(first.cover ? { cover_url: first.cover } : {}),
        }
      : post.kind === "STORIES"
        ? first.type === "video"
          ? { media_type: "STORIES", video_url: first.url }
          : { media_type: "STORIES", image_url: first.url }
        : { image_url: first.url, caption };
  const containerId = await createMediaContainer(token, igUserId, params);
  await save(post.id, { ...next, container_id: containerId });
  return "container";
}

/** 2ª etapa: espera a Meta processar e publica. */
async function continuePost(token: string, igUserId: string, post: PostRow): Promise<"container" | "published" | "waiting"> {
  if (post.status === "scheduled") {
    // Só segue se ainda estava agendado: se foi cancelado neste meio-tempo, não publica.
    const { data: moved } = await db()
      .from("scheduled_posts")
      .update({ status: "publishing" })
      .eq("id", post.id)
      .eq("status", "scheduled")
      .select("id");
    if (!moved?.length) return "waiting";
  }
  if (Date.now() - new Date(post.scheduled_at).getTime() > PROCESSING_TIMEOUT) {
    await fail(post.id, "A Meta não terminou de processar a mídia em 30 minutos.");
    return "waiting";
  }

  // Carrossel: todos os itens prontos → cria o container do carrossel.
  if (post.kind === "CAROUSEL" && !post.container_id) {
    const statuses = await Promise.all((post.children_ids ?? []).map((id) => getContainerStatus(token, id)));
    const broken = statuses.find((s) => s.code === "ERROR" || s.code === "EXPIRED");
    if (broken) await fail(post.id, `Um item do carrossel falhou na Meta: ${broken.detail ?? broken.code}`);
    if (broken) return "waiting";
    if (statuses.some((s) => s.code !== "FINISHED")) {
      await save(post.id, {});
      return "waiting";
    }
    const containerId = await createMediaContainer(token, igUserId, {
      media_type: "CAROUSEL",
      children: (post.children_ids ?? []).join(","),
      caption: post.caption ?? "",
    });
    await save(post.id, { container_id: containerId });
    return "container";
  }

  if (!post.container_id) {
    await fail(post.id, "Container perdido. Tente publicar de novo.");
    return "waiting";
  }

  const status = await getContainerStatus(token, post.container_id);
  if (status.code === "ERROR" || status.code === "EXPIRED") {
    await fail(post.id, `A Meta recusou a mídia: ${status.detail ?? status.code}`);
    return "waiting";
  }
  if (status.code !== "FINISHED") {
    await save(post.id, {});
    return "waiting";
  }

  // Última conferência: a conta pode ter sido removida, e o post cancelado, enquanto a Meta processava.
  const { data: still } = await db().from("scheduled_posts").select("id").eq("id", post.id).eq("status", "publishing");
  if (!still?.length) return "waiting";

  const mediaId = await publishContainer(token, igUserId, post.container_id);
  // Link do post: a Meta às vezes demora uns segundos para devolver, então tenta até 3 vezes.
  let permalink: string | null = null;
  for (let attempt = 0; attempt < 3 && !permalink; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      permalink = (await getMedia(token, mediaId)).permalink;
    } catch {
      // segue sem o link: o post já saiu
    }
  }
  const publishedAt = new Date().toISOString();
  const automationId = post.trigger ? await attachTrigger(post, mediaId, permalink, publishedAt) : null;
  // Já está no Instagram: grava mesmo que tenha sido cancelado neste segundo.
  await db()
    .from("scheduled_posts")
    .update({
      status: "published",
      published_media_id: mediaId,
      permalink,
      published_at: publishedAt,
      last_error: null,
      locked_until: null,
      ...(automationId ? { automation_id: automationId } : {}),
    })
    .eq("id", post.id);
  // O que estava guardado no nosso armazenamento não é mais necessário: a mídia está no Instagram.
  await removePreviewFiles(post.media).catch(() => {});
  return "published";
}

async function fail(postId: string, message: string) {
  const { data } = await save(postId, { status: "failed", last_error: message }).select("media");
  // Falhou de vez: os arquivos guardados não servem mais.
  for (const row of data ?? []) await removePreviewFiles(row.media).catch(() => {});
}

/** Liga o gatilho que veio com o post, já apontando para o post publicado. */
async function attachTrigger(post: PostRow, mediaId: string, permalink: string | null, publishedAt: string) {
  const t = post.trigger!;
  const [first] = post.media;
  const title = cutText((post.caption ?? "").split("\n")[0], 48).trim();
  const { data, error } = await db()
    .from("automations")
    .insert({
      account_id: post.account_id,
      name: title ? `Agenda: ${title}` : "Agenda: post publicado",
      template: t.template,
      media_id: mediaId,
      media_permalink: permalink,
      media_caption: post.caption,
      media_thumbnail_url: first?.url ?? null,
      media_type: post.kind === "REELS" ? "VIDEO" : post.kind === "CAROUSEL" ? "CAROUSEL_ALBUM" : "IMAGE",
      keywords: t.keywords,
      dm_text: t.dm_text,
      link_url: t.link_url,
      public_reply_text: t.public_reply_text,
      gate_text: t.gate_text,
      nudge_text: t.nudge_text,
      starts_at: publishedAt,
    })
    .select("id")
    .single<{ id: string }>();
  if (error) {
    console.error("[agenda] não deu para ligar o gatilho do post:", error.message);
    return null;
  }
  return data?.id ?? null;
}

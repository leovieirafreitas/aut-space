"use server";

import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import {
  cancelScheduledPost,
  createDirectReel,
  createScheduledPost,
  createUploadTarget,
  deleteResolvedPosts,
  isOurUrl,
  updateScheduledPost,
  type MediaInput,
  type NewPost,
  type PostKind,
} from "@/lib/agenda";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { createMediaContainer, getContainerStatus } from "@/lib/instagram";
import { currentOwner } from "@/lib/owner";

export async function cancelPostAction(formData: FormData) {
  await requireSession();
  const ok = await cancelScheduledPost(String(formData.get("id") ?? ""));
  redirect(`/agenda?${ok ? "cancelado=1" : "erro=cancelar"}`);
}

/** Exclui um post do histórico, ou todos os cancelados quando vem `todos=cancelados`. */
export async function deletePostAction(formData: FormData) {
  await requireSession();
  const account = await firstAccount();
  const all = formData.get("todos") === "cancelados";
  const removed = await deleteResolvedPosts(account.id, all ? undefined : String(formData.get("id") ?? ""));
  redirect(`/agenda?excluidos=${removed}`);
}

async function firstAccount() {
  const { data } = await db()
    .from("accounts")
    .select("id, ig_user_id, access_token_enc")
    .eq("owner", await currentOwner())
    .neq("status", "expired")
    .order("connected_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string; ig_user_id: string; access_token_enc: string }>();
  if (!data) throw new Error("Nenhuma conta do Instagram conectada.");
  return data;
}

const message = (err: unknown) => (err instanceof Error ? err.message : "Algo deu errado.");

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

/** 1º passo do envio direto: cria na Meta o container do Reel que vai receber o vídeo. */
export async function startReelUploadAction(
  caption: string,
  shareToFeed: boolean,
  coverUrl?: string | null,
): Promise<Result<{ containerId: string }>> {
  await requireSession();
  try {
    if (caption.length > 2200) return { ok: false, error: "A legenda pode ter até 2.200 caracteres." };
    const account = await firstAccount();
    const containerId = await createMediaContainer(decryptSecret(account.access_token_enc), account.ig_user_id, {
      media_type: "REELS",
      upload_type: "resumable",
      caption,
      share_to_feed: shareToFeed,
      // Capa escolhida: só aceita arquivo do nosso próprio armazenamento.
      ...(coverUrl && isOurUrl(coverUrl) ? { cover_url: coverUrl } : {}),
    });
    return { ok: true, containerId };
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

/** Endereço para o navegador mandar uma imagem ou um vídeo pequeno para o nosso armazenamento. */
export async function createUploadTargetAction(mime: string, size: number): Promise<Result<{ uploadUrl: string; publicUrl: string; storage: "r2" | "supabase" }>> {
  await requireSession();
  try {
    return { ok: true, ...(await createUploadTarget(mime, size)) };
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

export type PostDraft = {
  kind: PostKind;
  caption: string;
  /** ISO, ou null para publicar agora. */
  scheduledAt: string | null;
  /** Reel enviado direto para a Meta. */
  containerId?: string;
  fileName?: string;
  /** Cópia de prévia (partes) e capa, guardadas no nosso armazenamento. */
  previewUrls?: string[];
  posterUrl?: string | null;
  /** Mídias guardadas no nosso armazenamento. */
  media?: MediaInput[];
  trigger?: NewPost["trigger"];
};

/** Último passo: guarda o post na Agenda (ou manda publicar agora). */
export async function createPostAction(draft: PostDraft): Promise<Result<{ id: string }>> {
  await requireSession();
  try {
    const account = await firstAccount();
    const scheduledAt = draft.scheduledAt ? new Date(draft.scheduledAt) : null;
    if (draft.containerId) {
      if (!/^\d{5,30}$/.test(draft.containerId)) return { ok: false, error: "Envio inválido." };
      const status = await getContainerStatus(decryptSecret(account.access_token_enc), draft.containerId);
      if (status.code === "ERROR" || status.code === "EXPIRED") {
        return { ok: false, error: `A Meta recusou o vídeo: ${status.detail ?? status.code}` };
      }
      const created = await createDirectReel({
        accountId: account.id,
        containerId: draft.containerId,
        caption: draft.caption,
        scheduledAt,
        fileName: draft.fileName?.slice(0, 120) ?? null,
        previewUrls: draft.previewUrls,
        posterUrl: draft.posterUrl,
        trigger: draft.trigger,
      });
      return { ok: true, id: created.id };
    }
    const created = await createScheduledPost({
      accountId: account.id,
      kind: draft.kind,
      caption: draft.caption,
      media: draft.media ?? [],
      scheduledAt,
      trigger: draft.trigger,
    });
    return { ok: true, id: created.id };
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

/** Salva a edição de um post agendado: legenda, horário e capa. */
export async function updatePostAction(input: {
  id: string;
  caption: string;
  /** ISO do novo horário, ou null para não mexer. */
  scheduledAt: string | null;
  /** Endereço da capa nova, null para tirar, undefined para não mexer. */
  coverUrl?: string | null;
}): Promise<Result<object>> {
  await requireSession();
  try {
    const account = await firstAccount();
    if (input.coverUrl && !isOurUrl(input.coverUrl)) return { ok: false, error: "Capa inválida." };
    await updateScheduledPost(account.id, input.id, {
      caption: input.caption,
      scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
      coverUrl: input.coverUrl,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

"use server";

import { redirect } from "next/navigation";
import { accountAccess } from "@/lib/accounts";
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
import { createMediaContainer, getContainerStatus } from "@/lib/instagram";

export async function cancelPostAction(formData: FormData) {
  await requireSession();
  const ok = await cancelScheduledPost(String(formData.get("id") ?? ""));
  redirect(`/agenda?${ok ? "cancelado=1" : "erro=cancelar"}`);
}

/** Exclui um post do histórico, ou todos os cancelados da conta que vem em `cancelados`. */
export async function deletePostAction(formData: FormData) {
  await requireSession();
  const canceledOf = formData.get("cancelados");
  const removed = await deleteResolvedPosts(
    typeof canceledOf === "string" ? { canceledOf } : { id: String(formData.get("id") ?? "") },
  );
  redirect(`/agenda?excluidos=${removed}`);
}

const message = (err: unknown) => (err instanceof Error ? err.message : "Algo deu errado.");

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

/** 1º passo do envio direto: cria na Meta o container do Reel que vai receber o vídeo. */
export async function startReelUploadAction(
  accountId: string,
  caption: string,
  shareToFeed: boolean,
  coverUrl?: string | null,
): Promise<Result<{ containerId: string }>> {
  await requireSession();
  try {
    if (caption.length > 2200) return { ok: false, error: "A legenda pode ter até 2.200 caracteres." };
    const account = await accountAccess(accountId);
    const containerId = await createMediaContainer(account.token, account.igUserId, {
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
  /** A conta que estava aberta quando a pessoa começou o post, mesmo que ela troque de conta em outra aba. */
  accountId: string;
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
    const account = await accountAccess(draft.accountId);
    const scheduledAt = draft.scheduledAt ? new Date(draft.scheduledAt) : null;
    if (draft.containerId) {
      if (!/^\d{5,30}$/.test(draft.containerId)) return { ok: false, error: "Envio inválido." };
      const status = await getContainerStatus(account.token, draft.containerId);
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
    if (input.coverUrl && !isOurUrl(input.coverUrl)) return { ok: false, error: "Capa inválida." };
    await updateScheduledPost(input.id, {
      caption: input.caption,
      scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
      coverUrl: input.coverUrl,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

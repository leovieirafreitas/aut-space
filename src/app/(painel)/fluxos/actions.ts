"use server";

import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import {
  createAutomation,
  deleteAutomation,
  getAutomation,
  listAccountMediaPage,
  setAutomationActive,
  setAutomationArchived,
  updateAutomation,
  type NewAutomation,
} from "@/lib/automations";
import { runAutomations } from "@/lib/engine";
import { parseKeywords } from "@/lib/matching";
import { getTemplate } from "@/lib/templates";
import type { InstagramMedia } from "@/lib/instagram";
import { db } from "@/lib/db";

export type FormState = { error?: string };

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();

/** Lê e valida o formulário do fluxo. Devolve o fluxo pronto ou a mensagem de erro. */
async function readFlowForm(formData: FormData): Promise<{ flow: NewAutomation } | { error: string }> {
  const template = getTemplate(text(formData, "template"));
  if (!template?.available) return { error: "Esse modelo ainda não está disponível." };

  const accountId = text(formData, "accountId");
  const mediaId = text(formData, "mediaId");
  const name = text(formData, "name");
  const keywords = parseKeywords(text(formData, "keywords"));
  let dmText = text(formData, "dmText");
  const linkUrl = text(formData, "linkUrl") || null;
  const replyOn = formData.get("publicReplyEnabled") === "on";
  const publicReplyText = replyOn ? text(formData, "publicReplyText") : "";
  const gateText = template.gate ? text(formData, "gateText") : "";
  const nudgeText = template.gate ? text(formData, "nudgeText") : "";

  if (!name) return { error: "Dê um nome para o fluxo." };
  if (!mediaId) return { error: "Escolha o post ou Reel." };
  if (keywords.length === 0) return { error: "Coloque pelo menos uma palavra-chave." };
  if (keywords.length > 20) return { error: "Use no máximo 20 palavras-chave." };
  if (!dmText) return { error: template.gate ? "Escreva a mensagem com o link (para quem já segue)." : "Escreva a mensagem do direct." };
  if (template.gate && !gateText) return { error: "Escreva a mensagem para quem ainda não segue." };
  if (template.gate && !nudgeText) return { error: "Escreva o lembrete para quem tocar no botão sem seguir." };
  if (gateText.length > 1000 || nudgeText.length > 1000) return { error: "As mensagens podem ter até 1000 caracteres." };
  if (linkUrl && !/^https?:\/\/\S+\.\S+/i.test(linkUrl)) return { error: "O link precisa começar com https://" };
  if (/\{\{\s*link\s*\}\}/i.test(dmText) && !linkUrl) return { error: "A mensagem usa {{link}}, mas o link está vazio." };
  if (linkUrl && !/\{\{\s*link\s*\}\}/i.test(dmText)) dmText = `${dmText}\n{{link}}`;
  if (dmText.length > 1000) return { error: "A mensagem do direct pode ter até 1000 caracteres." };
  if (replyOn && !publicReplyText) return { error: "Escreva a resposta pública ou desligue essa opção." };
  if (publicReplyText.length > 300) return { error: "A resposta pública pode ter até 300 caracteres." };

  const { data: account } = await db().from("accounts").select("id").eq("id", accountId).maybeSingle();
  if (!account) return { error: "Conta não encontrada. Recarregue a página." };

  return {
    flow: {
      accountId,
      name,
      template: template.id,
      mediaId,
      keywords,
      dmText,
      linkUrl,
      publicReplyText: publicReplyText || null,
      gateText: gateText || null,
      nudgeText: nudgeText || null,
    },
  };
}

const failure = (err: unknown) => (err instanceof Error ? err.message : "erro desconhecido");

export async function createFlowAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireSession();
  const parsed = await readFlowForm(formData);
  if ("error" in parsed) return parsed;
  let id: string;
  try {
    id = await createAutomation(parsed.flow);
  } catch (err) {
    return { error: `Não deu para criar o fluxo: ${failure(err)}` };
  }
  redirect(`/fluxos/${id}?criado=1`);
}

export async function updateFlowAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireSession();
  const id = text(formData, "id");
  if (!(await getAutomation(id))) return { error: "Fluxo não encontrado." };
  const parsed = await readFlowForm(formData);
  if ("error" in parsed) return parsed;
  try {
    await updateAutomation(id, parsed.flow);
  } catch (err) {
    return { error: `Não deu para salvar: ${failure(err)}` };
  }
  redirect(`/fluxos/${id}?salvo=1`);
}

/** Para onde voltar depois de uma ação rápida (a lista ou o detalhe). */
const backTo = (formData: FormData, id: string) => (text(formData, "back") === "lista" ? "/fluxos" : `/fluxos/${id}`);

export async function toggleFlowAction(formData: FormData) {
  await requireSession();
  const id = text(formData, "id");
  await setAutomationActive(id, text(formData, "active") === "true");
  redirect(backTo(formData, id));
}

export async function archiveFlowAction(formData: FormData) {
  await requireSession();
  const id = text(formData, "id");
  await setAutomationArchived(id, true);
  redirect("/fluxos?arquivado=1");
}

export async function unarchiveFlowAction(formData: FormData) {
  await requireSession();
  const id = text(formData, "id");
  await setAutomationArchived(id, false);
  redirect("/fluxos?aba=arquivados&restaurado=1");
}

export async function deleteFlowAction(formData: FormData) {
  await requireSession();
  await deleteAutomation(text(formData, "id"));
  redirect("/fluxos?aba=arquivados&excluido=1");
}

/** Roda o fluxo na hora, sem esperar a próxima rodada. */
export async function runNowAction(formData: FormData) {
  await requireSession();
  const id = text(formData, "id");
  let query: string;
  try {
    const report = await runAutomations({ automationId: id });
    query = new URLSearchParams({
      verificado: "1",
      novos: String(report.matched),
      enviados: String(report.sent + report.gateDelivered),
      falhas: String(report.failed + report.errors.length),
      ...(report.skippedLocked > 0 ? { ocupado: "1" } : {}),
    }).toString();
  } catch {
    query = "verificado=erro";
  }
  redirect(`/fluxos/${id}?${query}`);
}

/** Janela "Ver mais posts": carrega mais uma página de posts da conta. */
export async function loadMoreMediaAction(
  accountId: string,
  after?: string,
): Promise<{ media: InstagramMedia[]; next: string | null; error?: string }> {
  await requireSession();
  try {
    return await listAccountMediaPage(accountId, after);
  } catch (err) {
    return { media: [], next: null, error: failure(err) };
  }
}

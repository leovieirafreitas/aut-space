"use server";

import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createAutomation, deleteAutomation, setAutomationActive } from "@/lib/automations";
import { runAutomations } from "@/lib/engine";
import { parseKeywords } from "@/lib/matching";
import { getTemplate } from "@/lib/templates";
import { db } from "@/lib/db";

export type FormState = { error?: string };

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();

/** Cria um gatilho a partir do formulário do modelo. */
export async function createAutomationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireSession();

  const template = getTemplate(text(formData, "template"));
  if (!template?.available) return { error: "Esse modelo ainda não está disponível." };

  const accountId = text(formData, "accountId");
  const mediaId = text(formData, "mediaId");
  const name = text(formData, "name");
  const keywords = parseKeywords(text(formData, "keywords"));
  let dmText = text(formData, "dmText");
  const linkUrl = text(formData, "linkUrl") || null;
  const publicReplyText = formData.get("publicReplyEnabled") === "on" ? text(formData, "publicReplyText") : "";
  const gateText = template.gate ? text(formData, "gateText") : "";
  const nudgeText = template.gate ? text(formData, "nudgeText") : "";

  if (!name) return { error: "Dê um nome para o gatilho." };
  if (!mediaId) return { error: "Escolha o post que o gatilho vai vigiar." };
  if (keywords.length === 0) return { error: "Coloque pelo menos uma palavra-chave." };
  if (keywords.length > 20) return { error: "Use no máximo 20 palavras-chave." };
  if (!dmText) return { error: template.gate ? "Escreva a mensagem com o link (para quem já segue)." : "Escreva a mensagem do direct." };
  if (template.gate && !gateText) return { error: "Escreva a mensagem para quem ainda não segue." };
  if (template.gate && !nudgeText) return { error: "Escreva o lembrete para quem tocar no botão sem seguir." };
  if (gateText.length > 1000 || nudgeText.length > 1000) return { error: "As mensagens do portão podem ter até 1000 caracteres." };
  if (linkUrl && !/^https?:\/\/\S+\.\S+/i.test(linkUrl)) return { error: "O link precisa começar com https://" };
  if (/\{\{\s*link\s*\}\}/i.test(dmText) && !linkUrl) return { error: "A mensagem usa {{link}}, mas o link está vazio." };
  // Se tem link e o texto não diz onde ele entra, vai no final.
  if (linkUrl && !/\{\{\s*link\s*\}\}/i.test(dmText)) dmText = `${dmText}\n{{link}}`;
  if (dmText.length > 1000) return { error: "A mensagem do direct pode ter até 1000 caracteres." };
  if (formData.get("publicReplyEnabled") === "on" && !publicReplyText) {
    return { error: "Escreva a resposta pública ou desligue essa opção." };
  }
  if (publicReplyText.length > 300) return { error: "A resposta pública pode ter até 300 caracteres." };

  const { data: account } = await db().from("accounts").select("id").eq("id", accountId).maybeSingle();
  if (!account) return { error: "Conta não encontrada. Recarregue a página." };

  let id: string;
  try {
    id = await createAutomation({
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
    });
  } catch (err) {
    return { error: `Não deu para criar o gatilho: ${err instanceof Error ? err.message : "erro desconhecido"}` };
  }

  redirect(`/gatilhos/${id}?criado=1`);
}

export async function toggleAutomationAction(formData: FormData) {
  await requireSession();
  const id = text(formData, "id");
  await setAutomationActive(id, text(formData, "active") === "true");
  redirect(`/gatilhos/${id}`);
}

/** Roda o gatilho na hora, sem esperar o próximo minuto. */
export async function runNowAction(formData: FormData) {
  await requireSession();
  const id = text(formData, "id");
  let query: string;
  try {
    const report = await runAutomations({ automationId: id });
    query = new URLSearchParams({
      verificado: "1",
      novos: String(report.matched),
      enviados: String(report.sent),
      falhas: String(report.failed + report.errors.length),
      ...(report.skippedLocked > 0 ? { ocupado: "1" } : {}),
    }).toString();
  } catch {
    query = "verificado=erro";
  }
  redirect(`/gatilhos/${id}?${query}`);
}

export async function deleteAutomationAction(formData: FormData) {
  await requireSession();
  await deleteAutomation(text(formData, "id"));
  redirect("/gatilhos?excluido=1");
}

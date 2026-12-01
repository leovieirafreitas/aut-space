import "server-only";
import { db } from "./db";
import { parseKeywords } from "./matching";
import { getTemplate, STORY_MEDIA_ID } from "./templates";
import type { NewAutomation } from "./automations";

/* Validação de um fluxo vindo de formulário (painel) ou de FormData montado pelo MCP. */

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();

/** Lê e valida o formulário do fluxo. Devolve o fluxo pronto ou a mensagem de erro. */
export async function readFlowForm(formData: FormData): Promise<{ flow: NewAutomation } | { error: string }> {
  const template = getTemplate(text(formData, "template"));
  if (!template?.available) return { error: "Esse modelo ainda não está disponível." };

  const accountId = text(formData, "accountId");
  const story = Boolean(template.story);
  const mediaId = story ? STORY_MEDIA_ID : text(formData, "mediaId");
  const name = text(formData, "name");
  const keywords = parseKeywords(text(formData, "keywords"));
  let dmText = text(formData, "dmText");
  const buttons = readButtons(formData, "button");
  if ("error" in buttons) return buttons;
  const linkUrl = buttons.list[0]?.url ?? null;
  const followOn = formData.get("followupEnabled") === "on";
  const followupText = followOn ? text(formData, "followupText") : "";
  const followupLabel = followOn ? text(formData, "followupLabel") : "";
  const followupButtons = followOn ? readButtons(formData, "followupButton") : { list: [] };
  if ("error" in followupButtons) return followupButtons;
  // Resposta a story acontece no direct: não existe comentário para responder em público.
  const replyOn = !story && formData.get("publicReplyEnabled") === "on";
  const publicReplyText = replyOn ? text(formData, "publicReplyText") : "";
  const gateText = template.gate ? text(formData, "gateText") : "";
  const nudgeText = template.gate ? text(formData, "nudgeText") : "";

  if (!name) return { error: "Dê um nome para o fluxo." };
  if (!mediaId) return { error: "Escolha o post ou Reel." };
  // No story, sem palavra-chave = vale para qualquer resposta.
  if (keywords.length === 0 && !story) return { error: "Coloque pelo menos uma palavra-chave." };
  if (keywords.length > 20) return { error: "Use no máximo 20 palavras-chave." };
  if (!dmText) return { error: template.gate ? "Escreva a mensagem com o link (para quem já segue)." : "Escreva a mensagem do direct." };
  if (template.gate && !gateText) return { error: "Escreva a mensagem para quem ainda não segue." };
  if (template.gate && !nudgeText) return { error: "Escreva o lembrete para quem tocar no botão sem seguir." };
  if (gateText.length > 1000 || nudgeText.length > 1000) return { error: "As mensagens podem ter até 1000 caracteres." };
  if (followOn && !followupText) return { error: "Escreva a mensagem seguinte ou desligue essa opção." };
  if (followupText.length > 640) return { error: "A mensagem seguinte pode ter até 640 caracteres." };
  if (followupLabel.length > 20) return { error: "O botão que chama a mensagem seguinte pode ter até 20 caracteres." };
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
      buttons: buttons.list,
      followupText: followupText || null,
      followupButtons: followupButtons.list,
      followupLabel: followupLabel || null,
    },
  };
}

/** Lê até 3 botões de link do formulário (prefix-label-0, prefix-url-0…). */
function readButtons(formData: FormData, prefix: string): { list: { label: string; url: string }[] } | { error: string } {
  const list: { label: string; url: string }[] = [];
  for (let i = 0; i < 3; i++) {
    const label = text(formData, `${prefix}-label-${i}`);
    const url = text(formData, `${prefix}-url-${i}`);
    if (!label && !url) continue;
    if (!url) return { error: `Falta o link do botão “${label}”.` };
    if (!/^https?:\/\/\S+\.\S+/i.test(url)) return { error: `O link “${url}” precisa começar com https://` };
    if (label.length > 20) return { error: `O nome do botão “${label}” pode ter até 20 caracteres.` };
    list.push({ label: label || "Abrir o link", url });
  }
  return { list };
}


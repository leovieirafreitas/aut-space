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
} from "@/lib/automations";
import { runAutomations } from "@/lib/engine";
import type { InstagramMedia } from "@/lib/instagram";
import { readFlowForm } from "@/lib/flow-input";

export type FormState = { error?: string };

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "").trim();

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

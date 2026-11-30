"use server";

import { refresh } from "next/cache";
import { requireSession } from "@/lib/auth";
import { refreshDashboards } from "@/lib/insights";

export type RefreshState = { error?: string; ok?: boolean };

/** Botão "Atualizar dados": busca na Meta e guarda no sistema. */
export async function refreshDataAction(): Promise<RefreshState> {
  await requireSession();
  try {
    await refreshDashboards();
    refresh();
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Não deu para atualizar agora." };
  }
}

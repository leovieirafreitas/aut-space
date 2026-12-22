"use server";

import { refresh } from "next/cache";
import { currentAccount } from "@/lib/accounts";
import { requireSession } from "@/lib/auth";
import { refreshDashboards } from "@/lib/insights";

export type RefreshState = { error?: string; ok?: boolean };

/** Botão "Atualizar dados": busca na Meta os números da conta aberta e guarda no sistema. */
export async function refreshDataAction(): Promise<RefreshState> {
  await requireSession();
  try {
    const account = await currentAccount();
    if (!account) return { error: "Nenhuma conta do Instagram conectada." };
    if (account.status === "expired") return { error: `O acesso de @${account.username} venceu. Reconecte a conta em Contas.` };
    await refreshDashboards({ accountId: account.id });
    refresh();
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Não deu para atualizar agora." };
  }
}

"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { ACCOUNT_COOKIE, disconnectAccount, ownsAccount } from "@/lib/accounts";
import { cancelPostsOf } from "@/lib/agenda";
import { requireSession } from "@/lib/auth";
import { cookiesAreSecure } from "@/lib/env";
import { turnOffNotices } from "@/lib/instagram";

const SECTIONS = ["inicio", "dados", "modelos", "fluxos", "contatos", "agenda", "contas", "integracoes"];

/** Troca a conta aberta no painel. Volta para o começo da mesma seção: um fluxo aberto é da conta anterior. */
export async function chooseAccountAction(formData: FormData) {
  await requireSession();
  const id = String(formData.get("conta") ?? "");
  if (await ownsAccount(id)) {
    (await cookies()).set(ACCOUNT_COOKIE, id, {
      httpOnly: true,
      secure: cookiesAreSecure(),
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  const section = String(formData.get("de") ?? "").split("/")[1];
  redirect(`/${SECTIONS.includes(section) ? section : "inicio"}`);
}

/** Remove uma conta do painel. Os dados dela ficam guardados por um tempo (veja REMOVED em accounts.ts). */
export async function removeAccountAction(formData: FormData) {
  await requireSession();
  const id = String(formData.get("conta") ?? "");
  let query = "erro=remover";
  try {
    // Primeiro os posts: se algo falhar no meio, a conta continua na tela e dá para tentar de novo.
    if ((await ownsAccount(id)) && (await cancelPostsOf(id)) > 0) query = "erro=remover_posts";
    const removed = await disconnectAccount(id);
    if (removed) {
      query = `removida=${encodeURIComponent(removed.username)}`;
      const { token, igUserId, username } = removed;
      if (token) {
        after(() =>
          turnOffNotices(token, igUserId).catch((err) =>
            console.error(`[contas] a Meta não desligou os avisos de @${username} (serão ignorados):`, err instanceof Error ? err.message : err),
          ),
        );
      }
    }
  } catch (err) {
    console.error("[contas] não consegui remover a conta:", err instanceof Error ? err.message : err);
  }
  // O menu também mostra as contas.
  refresh();
  redirect(`/contas?${query}`);
}

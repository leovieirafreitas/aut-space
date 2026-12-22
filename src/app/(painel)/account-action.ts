"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ACCOUNT_COOKIE, ownsAccount } from "@/lib/accounts";
import { requireSession } from "@/lib/auth";
import { cookiesAreSecure } from "@/lib/env";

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

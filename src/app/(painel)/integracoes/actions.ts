"use server";

import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createApiToken, revokeApiToken } from "@/lib/api-tokens";
import { env } from "@/lib/env";

export type TokenState = { url?: string; error?: string };

/** Cria uma chave e devolve o endereço completo do MCP (aparece uma vez só). */
export async function createTokenAction(_prev: TokenState, formData: FormData): Promise<TokenState> {
  await requireSession();
  const name = String(formData.get("name") ?? "").trim() || "Claude";
  if (name.length > 60) return { error: "O nome pode ter até 60 caracteres." };
  try {
    const { token } = await createApiToken(name);
    return { url: `${env.appUrl}/api/mcp/${token}` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Não deu para criar a chave." };
  }
}

export async function revokeTokenAction(formData: FormData) {
  await requireSession();
  await revokeApiToken(String(formData.get("id") ?? ""));
  redirect("/integracoes?revogada=1");
}

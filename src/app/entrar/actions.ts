"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { loginGuard } from "@/lib/login-guard";
import { verifyPassword } from "@/lib/password";
import { SESSION_COOKIE, sealSession, sessionCookieOptions } from "@/lib/session";

export type LoginState = { error?: string; email?: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Entra no painel com e-mail e senha. A senha é conferida contra o hash scrypt do ADMIN_PASSWORD_HASH. */
export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "Preencha o e-mail e a senha.", email };

  const guard = await loginGuard();
  if (guard.blocked) {
    await sleep(600);
    return { error: "Muitas tentativas. Espere 15 minutos e tente de novo.", email };
  }

  let ok = false;
  try {
    // Login principal ou, se estiver ligado, o do analista da Meta (que entra num espaço separado).
    const reviewer = env.reviewer;
    const isReviewer = reviewer !== null && safeEqual(email, reviewer.email);
    const sameEmail = isReviewer || safeEqual(email, env.adminEmail);
    // Confere a senha mesmo com e-mail errado, para o tempo de resposta não entregar qual dos dois errou.
    const samePassword = await verifyPassword(password, isReviewer ? reviewer.passwordHash : env.adminPasswordHash);
    ok = sameEmail && samePassword;
  } catch {
    return { error: "O login não está configurado no servidor (ADMIN_EMAIL e ADMIN_PASSWORD_HASH).", email };
  }

  if (!ok) {
    await guard.recordFailure();
    await sleep(600); // freia tentativas em sequência
    return { error: "E-mail ou senha incorretos.", email };
  }

  await guard.recordSuccess();
  (await cookies()).set(SESSION_COOKIE, sealSession({ email }), sessionCookieOptions());
  redirect("/inicio");
}

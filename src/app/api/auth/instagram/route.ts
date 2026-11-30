import { NextResponse, connection, type NextRequest } from "next/server";
import { cookiesAreSecure } from "@/lib/env";
import { randomToken } from "@/lib/crypto";
import { buildAuthorizeUrl } from "@/lib/instagram";
import { OAUTH_STATE_COOKIE, SESSION_COOKIE, unsealSession } from "@/lib/session";

/**
 * Começa o login unificado: gera um "state" contra CSRF, guarda num cookie de 10 minutos
 * e manda a pessoa para a tela oficial da Meta (entrar com Instagram ou Facebook).
 */
export async function GET(request: NextRequest) {
  // Sempre na hora da requisição: cada login tem o seu state.
  await connection();
  if (!unsealSession(request.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.redirect(new URL("/entrar", request.url));
  }
  const state = randomToken();

  let authorizeUrl: string;
  try {
    authorizeUrl = buildAuthorizeUrl({ state });
  } catch (err) {
    console.error("[auth] configuração incompleta:", err instanceof Error ? err.message : err);
    return NextResponse.redirect(new URL("/contas?erro=config", request.url));
  }

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: cookiesAreSecure(),
    sameSite: "lax",
    path: "/api/auth/instagram",
    maxAge: 60 * 10,
  });
  return response;
}

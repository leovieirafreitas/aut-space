import { NextResponse, after, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import {
  exchangeCodeForToken,
  getAssignedInstagramAccounts,
  getClientBusinessId,
  getInstagramProfile,
  inspectToken,
  InstagramApiError,
} from "@/lib/instagram";
import { AccountOwnedElsewhereError, saveConnectedAccount } from "@/lib/accounts";
import { ensureNotices } from "@/lib/maintenance";
import { OAUTH_STATE_COOKIE, SESSION_COOKIE, unsealSession } from "@/lib/session";

/**
 * Volta da Meta depois do login unificado:
 * código → token da empresa (BISU) → contas do Instagram compartilhadas → perfis →
 * salva as contas permitidas, com o token criptografado → abre a sessão.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  // Só quem já entrou no painel (e-mail e senha) pode conectar um Instagram. A conta fica com o dono desse login.
  const session = unsealSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    return NextResponse.redirect(new URL("/entrar", request.url));
  }

  const fail = (code: string, detail?: unknown) => {
    if (detail) {
      console.error(`[auth] falha no login (${code}):`, detail instanceof Error ? detail.message : detail);
    }
    const response = NextResponse.redirect(new URL(`/contas?erro=${code}`, request.url));
    response.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/instagram" });
    return response;
  };

  // A pessoa cancelou ou a Meta recusou.
  if (params.get("error")) {
    return fail(params.get("error_reason") === "user_denied" ? "negado" : "meta", params.get("error_description"));
  }

  // O state precisa bater com o cookie que guardamos ao mandar a pessoa para a Meta.
  const state = params.get("state");
  const expectedState = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  if (!state || !expectedState || !safeEqual(state, expectedState)) {
    return fail("estado");
  }

  const code = params.get("code");
  if (!code) return fail("codigo");

  // A lista de @ permitidos vale para o login principal. O analista da Meta conecta a conta de teste dele,
  // que fica no espaço separado dele e não enxerga nada do login principal.
  let allowed: string[] | null = null;
  if (session.owner === "admin") {
    try {
      allowed = env.allowedUsernames;
      if (allowed.length === 0) return fail("config", "ALLOWED_IG_USERNAMES está vazio");
    } catch (err) {
      return fail("config", err);
    }
  }

  try {
    const { accessToken } = await exchangeCodeForToken(code);
    const token = await inspectToken(accessToken);
    if (!token.isValid) return fail("troca", "debug_token: token inválido");

    const [clientBusinessId, assigned] = await Promise.all([
      getClientBusinessId(accessToken).catch(() => null),
      getAssignedInstagramAccounts(accessToken),
    ]);
    if (assigned.length === 0) return fail("sem_conta");

    const profiles = await Promise.all(assigned.map((account) => getInstagramProfile(accessToken, account.id)));
    const permitted = allowed
      ? profiles.filter((profile) => allowed.includes(profile.username.toLowerCase()))
      : profiles;
    if (permitted.length === 0) {
      return fail("nao_permitida", `nenhuma de ${profiles.map((p) => "@" + p.username).join(", ")} está em ALLOWED_IG_USERNAMES`);
    }

    try {
      for (const profile of permitted) {
        await saveConnectedAccount({ profile, accessToken, token, clientBusinessId, owner: session.owner });
      }
    } catch (err) {
      return fail(err instanceof AccountOwnedElsewhereError ? "outro_login" : "banco", err);
    }
    // Pede à Meta para avisar na hora os comentários e directs destas contas.
    after(async () => {
      for (const profile of permitted) await ensureNotices(profile.username, profile.igUserId, accessToken);
    });

    const response = NextResponse.redirect(new URL(`/contas?conectada=${permitted.length}`, request.url));
    response.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/instagram" });
    return response;
  } catch (err) {
    return fail(err instanceof InstagramApiError ? "troca" : "config", err);
  }
}

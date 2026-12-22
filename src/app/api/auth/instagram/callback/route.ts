import { after, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import {
  exchangeCodeForToken,
  getAssignedInstagramAccounts,
  getClientBusinessId,
  getInstagramProfile,
  inspectToken,
  InstagramApiError,
} from "@/lib/instagram";
import { AccountOwnedElsewhereError, connectedIgUserIds, MAX_ACCOUNTS, saveConnectedAccount } from "@/lib/accounts";
import { ensureNotices } from "@/lib/maintenance";
import { goTo } from "@/lib/redirect";
import { OAUTH_STATE_COOKIE, SESSION_COOKIE, unsealSession } from "@/lib/session";

/**
 * Volta da Meta depois do login unificado:
 * código → token da empresa (BISU) → contas do Instagram compartilhadas → perfis →
 * salva as contas, com o token criptografado, até o limite de cada login.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  // Só quem já entrou no painel (e-mail e senha) pode conectar um Instagram. A conta fica com o dono desse login.
  const session = unsealSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    return goTo("/entrar");
  }

  const fail = (code: string, detail?: unknown, extra: Record<string, string> = {}) => {
    if (detail) {
      console.error(`[auth] falha no login (${code}):`, detail instanceof Error ? detail.message : detail);
    }
    const response = goTo(`/contas?${new URLSearchParams({ erro: code, ...extra })}`);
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

    // Quem já está conectada sempre passa (é uma reconexão). As novas só entram se couberem todas:
    // escolher por conta própria quais ficam de fora conectaria a conta errada.
    let saved: typeof profiles;
    let added: number;
    let free: number;
    const done: typeof profiles = [];
    /** Contas que tinham sido removidas do painel e voltaram agora. */
    const back: string[] = [];
    const cameBack = () => (back.length > 0 ? { voltou: back.join(",") } : undefined);
    // Pede à Meta para avisar na hora os comentários e directs das contas salvas, mesmo que uma delas dê erro.
    after(async () => {
      for (const profile of done) await ensureNotices(profile.username, profile.igUserId, accessToken);
    });
    try {
      const known = await connectedIgUserIds(session.owner);
      added = profiles.filter((profile) => !known.has(profile.igUserId)).length;
      free = Math.max(0, MAX_ACCOUNTS - known.size);
      saved = added <= free ? profiles : profiles.filter((profile) => known.has(profile.igUserId));
      for (const profile of saved) {
        if (await saveConnectedAccount({ profile, accessToken, token, clientBusinessId, owner: session.owner })) {
          back.push(profile.username);
        }
        done.push(profile);
      }
    } catch (err) {
      if (err instanceof AccountOwnedElsewhereError) return fail(err.removed ? "removida_outro" : "outro_login", err, cameBack());
      return fail("banco", err, cameBack());
    }
    if (added > free) return fail("limite", undefined, { novas: String(added), vagas: String(free) });

    const query = new URLSearchParams({ conectada: String(saved.length), ...cameBack() });
    const response = goTo(`/contas?${query}`);
    response.cookies.delete({ name: OAUTH_STATE_COOKIE, path: "/api/auth/instagram" });
    return response;
  } catch (err) {
    return fail(err instanceof InstagramApiError ? "troca" : "config", err);
  }
}

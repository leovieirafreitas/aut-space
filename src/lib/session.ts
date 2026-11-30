import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { cookiesAreSecure } from "./env";
import { safeEqual, sign } from "./crypto";

/*
  Sessão do painel: um cookie assinado (HMAC) com a conta do Instagram que entrou.
  Quem pode entrar é decidido no login (ALLOWED_IG_USERNAMES). Aqui só conferimos a assinatura.
*/

export const SESSION_COOKIE = "aut_session";
/** Cookie de 10 minutos com o "state" do OAuth, contra CSRF no login. */
export const OAUTH_STATE_COOKIE = "aut_oauth_state";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 dias

export type Session = {
  igUserId: string;
  username: string;
  /** Expiração em segundos desde 1970. */
  exp: number;
};

export function sealSession(data: Omit<Session, "exp">): string {
  const session: Session = { ...data, exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS };
  const body = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function unsealSession(raw: string | undefined): Session | null {
  if (!raw) return null;
  try {
    const [body, signature] = raw.split(".");
    if (!body || !signature || !safeEqual(signature, sign(body))) return null;
    const session = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Session;
    if (!session.igUserId || !session.username || session.exp * 1000 < Date.now()) return null;
    return session;
  } catch {
    // Assinatura inválida, JSON quebrado ou SESSION_SECRET ausente: sem sessão.
    return null;
  }
}

export async function getSession(): Promise<Session | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE)?.value;
  // A validade da sessão depende do relógio: só confere na hora da requisição, nunca no pré-render.
  await connection();
  return unsealSession(raw);
}

/** Para páginas e Server Actions do painel: sem sessão válida, volta para a entrada. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/");
  return session;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: cookiesAreSecure(),
    sameSite: "lax" as const,
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  };
}

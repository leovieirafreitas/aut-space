import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { cookiesAreSecure, env } from "./env";
import { safeEqual, sign } from "./crypto";

/*
  Sessão do painel: um cookie assinado (HMAC) com o e-mail de quem entrou com e-mail e senha.
  O Instagram é conectado depois, lá dentro. Aqui só conferimos a assinatura e a validade.
*/

export const SESSION_COOKIE = "aut_session";
/** Cookie de 10 minutos com o "state" do OAuth, contra CSRF no login. */
export const OAUTH_STATE_COOKIE = "aut_oauth_state";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 dias

/**
 * Dono dos dados. Cada conta do Instagram pertence a um dono, e cada login só vê as contas do seu dono.
 * "admin" é o login principal; "reviewer" é o login do analista da Meta.
 */
export type Owner = "admin" | "reviewer";

export type Session = {
  email: string;
  /** Vem do e-mail, conferido a cada requisição: se o login do analista for desligado, a sessão dele cai. */
  owner: Owner;
  /** Expiração em segundos desde 1970. */
  exp: number;
};

/** Qual dono corresponde a este e-mail, ou null se o e-mail não tem mais acesso. */
export function ownerForEmail(email: string): Owner | null {
  if (safeEqual(email, env.adminEmail)) return "admin";
  const reviewer = env.reviewer;
  if (reviewer && safeEqual(email, reviewer.email)) return "reviewer";
  return null;
}

export function sealSession(data: { email: string }): string {
  const session = { email: data.email, exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS };
  const body = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function unsealSession(raw: string | undefined): Session | null {
  if (!raw) return null;
  try {
    const [body, signature] = raw.split(".");
    if (!body || !signature || !safeEqual(signature, sign(body))) return null;
    const session = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { email?: string; exp?: number };
    if (!session.email || !session.exp || session.exp * 1000 < Date.now()) return null;
    const owner = ownerForEmail(session.email);
    if (!owner) return null;
    return { email: session.email, owner, exp: session.exp };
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

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: cookiesAreSecure(),
    sameSite: "lax" as const,
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  };
}

import "server-only";
import { headers } from "next/headers";
import { db } from "./db";
import { sign } from "./crypto";

/*
  Freio contra força bruta no login do painel.
  - 5 senhas erradas do mesmo IP em 15 min: bloqueia aquele IP até a janela passar.
  - 30 erradas no total em 15 min (ataque espalhado por vários IPs): bloqueia todo mundo.
  O IP é guardado só como hash (HMAC), nunca em claro.
*/

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_IP = 5;
const MAX_GLOBAL = 30;

async function ipHash(): Promise<string> {
  const h = await headers();
  // Quem preenche x-real-ip é o proxy na frente do servidor (Traefik), que por padrão descarta o que o visitante mandar.
  const ip = h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "desconhecido";
  return sign(`ip:${ip}`).slice(0, 32);
}

export type LoginGuard = { blocked: boolean; recordFailure: () => Promise<void>; recordSuccess: () => Promise<void> };

export async function loginGuard(): Promise<LoginGuard> {
  const hash = await ipHash();
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const head = { count: "exact" as const, head: true };
  const [mine, all] = await Promise.all([
    db().from("login_attempts").select("id", head).eq("success", false).eq("ip_hash", hash).gte("created_at", since),
    db().from("login_attempts").select("id", head).eq("success", false).gte("created_at", since),
  ]);
  // Se o banco falhar, não dá para contar: bloqueia por segurança.
  const blocked = Boolean(mine.error || all.error) || (mine.count ?? 0) >= MAX_PER_IP || (all.count ?? 0) >= MAX_GLOBAL;

  return {
    blocked,
    recordFailure: async () => {
      await db().from("login_attempts").insert({ ip_hash: hash, success: false });
    },
    recordSuccess: async () => {
      await db().from("login_attempts").insert({ ip_hash: hash, success: true });
      // Limpa o histórico antigo (mais de 7 dias).
      await db().from("login_attempts").delete().lt("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString());
    },
  };
}
